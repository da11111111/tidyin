import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Alert } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { readSetting, saveSetting } from './database';
import { reportException } from './diagnostics';
import { readAndIndex } from './libraryRefresh';
import { beginWork, endWork, updateWork } from './backgroundWork';
import { offerAd } from './monetization';
import { createZipFile, extractRarFiles, extractZipFile, importPickedFile, type ImportedCopy } from './importFiles';
import { extractionFolderName } from './archiveDestination';
import { activeImportedArchives, retireArchives } from './archiveDisposal';
import type { ArchiveSource } from './archiveRetention';
import { createIndexedFolder, moveIndexedFiles } from './libraryIndex';
import type { useLabels } from './labels';
import { canRetryImport, failureMessageKey } from './operationFailures';
import { selectionPath, type MoveSelection } from './moveSelection';
import { pickImportFiles, rarHeaders, releaseImportSources, removeImportedOriginal,
  watchArchiveProgress, watchImportProgress, type DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import { planZipSelection, type ZipSelection } from './zipSelection';
import { planRarGroup } from './rarVolumes';
import { listTrash, purgeTrashEntry, restoreTrash, trashSelected } from './trash';
import { planTrashSelection } from './trashPlan';

const permanentDeleteSetting = 'permanentDeleteOnDelete';

type FileActionContext = {
  db: SQLiteDatabase;
  text: ReturnType<typeof useLabels>;
  path: readonly string[];
  listing: DirectoryListing;
  indexed: boolean;
  restoringTrash: readonly string[];
  clearRestoringTrash: () => void;
  inFlight: { current: boolean };
  selected: readonly ZipSelection[] | null;
  selection: (item: ScannedEntry | LibraryMatch) => ZipSelection | null;
  setSelected: Dispatch<SetStateAction<readonly ZipSelection[] | null>>;
  setMoving: Dispatch<SetStateAction<readonly MoveSelection[] | null>>;
  setListing: (value: DirectoryListing) => void;
  setIndexed: (value: boolean) => void;
  onRefreshed: (result: Awaited<ReturnType<typeof readAndIndex>>) => void;
  setRecoveryPending: (value: boolean) => void;
  setLoading: (value: boolean) => void;
  setNotice: (value: string) => void;
};

export function useLibraryFileActions(context: FileActionContext) {
  const { db, text, path, listing, indexed, restoringTrash, clearRestoringTrash, inFlight, selected, selection,
    setSelected, setMoving, setListing, setIndexed, onRefreshed, setRecoveryPending, setLoading, setNotice } = context;
  const importJob = useRef<AbortController | null>(null);
  const [importProgress, setImportProgress] = useState<{ file: number; count: number; percent: number }>();
  const [zipProgress, setZipProgress] = useState<{ mode: 'compress' | 'extract'; percent: number }>();
  const archiveJob = useRef<AbortController | null>(null);
  const backgroundId = useRef<string | null>(null);
  const missingVolumes = useRef<Iterator<string> | null>(null);
  const [missingNames, setMissingNames] = useState<string[]>([]);
  const [moreMissing, setMoreMissing] = useState(false);
  const [archiveDisposition, setArchiveDisposition] = useState<{ rootId: string; sources: ArchiveSource[] }>();
  const [trashConfirmationEntries, setTrashConfirmationEntries] = useState<readonly ZipSelection[] | null>(null);
  const [permanentDelete, setPermanentDelete] = useState(false);
  const [deletePreferenceReady, setDeletePreferenceReady] = useState(false);
  const [deletePreferenceSaving, setDeletePreferenceSaving] = useState(false);
  const [retryImport, setRetryImport] = useState<Awaited<ReturnType<typeof pickImportFiles>>>([]);
  const [keepSource, setKeepSource] = useState<readonly ImportedCopy[]>([]);

  useEffect(() => {
    let active = true;
    void readSetting(db, permanentDeleteSetting).then((value) => {
      if (active) setPermanentDelete(value === true);
    }).catch((error) => {
      reportException('index', 'readPermanentDeleteSetting', error);
      if (active) setNotice(text.trashBlocked);
    }).finally(() => {
      if (active) setDeletePreferenceReady(true);
    });
    return () => { active = false; };
  }, [db, setNotice, text.trashBlocked]);

  async function updatePermanentDelete(value: boolean) {
    if (deletePreferenceSaving || !deletePreferenceReady) return;
    setDeletePreferenceSaving(true);
    try {
      await saveSetting(db, permanentDeleteSetting, value);
      setPermanentDelete(value);
    } catch (error) {
      reportException('index', 'savePermanentDeleteSetting', error);
      setNotice(text.trashBlocked);
    } finally {
      setDeletePreferenceSaving(false);
    }
  }
  async function importFiles(pick: typeof pickImportFiles, retrying = false, fromFiles = false) {
    if (listing.status !== 'complete' || inFlight.current) return;
    const rootId = listing.rootId;
    const controller = new AbortController();
    importJob.current = controller;
    inFlight.current = true;
    setLoading(true);
    setNotice('');
    setRetryImport([]);
    setKeepSource([]);
    setArchiveDisposition(undefined);
    if (!retrying) releaseImportSources();
    let subscription: ReturnType<typeof watchImportProgress>;
    let success = false;
    let ad: Promise<void> = Promise.resolve();
    let notice = '';
    let copiesToKeep: ImportedCopy[] = [];
    const retryable: Awaited<ReturnType<typeof pickImportFiles>> = [];
    try {
      const selectedFiles = await pick();
      if (selectedFiles.length) {
        backgroundId.current = await beginWork('import', text.importTitle, text.backgroundProcessing, controller);
        ad = offerAd('import');
      }
      let saved = 0;
      let skipped = 0;
      let issues = 0;
      const reasons = new Set<NonNullable<ReturnType<typeof failureMessageKey>>>();
      const batch: ImportedCopy[] = [];
      for (const [index, file] of selectedFiles.entries()) {
        if (controller.signal.aborted) break;
        const progress = { file: index + 1, count: selectedFiles.length, percent: 0 };
        setImportProgress(progress);
        subscription = watchImportProgress(({ id, copied, total }) => {
          if (id === file.id && total > 0) {
            setImportProgress({ ...progress, percent: Math.round(copied / total * 100) });
            updateWork(backgroundId.current, (index + copied / total) / selectedFiles.length * 100);
          }
        });
        const result = await importPickedFile(db, rootId, path, file, controller.signal, batch);
        updateWork(backgroundId.current, (index + 1) / selectedFiles.length * 100);
        subscription?.remove();
        subscription = undefined;
        if (result === 'committed') saved++;
        else if (result === 'skipped' || result === 'duplicate') skipped++;
        else if (result !== 'cancelled') {
          issues++;
          const reason = failureMessageKey(result);
          if (reason) reasons.add(reason);
          if (canRetryImport(result)) retryable.push(file);
        }
      }
      if (selectedFiles.length) {
        const refreshed = await readAndIndex(db, path, rootId);
        setListing(refreshed.listing);
        setIndexed(refreshed.indexed);
        onRefreshed(refreshed);
        setRecoveryPending(refreshed.recoveryPending);
        notice = [text.importResult(saved, skipped, issues, controller.signal.aborted), ...[...reasons].map((key) => text[key])].join('\n');
      }
      if (fromFiles && !controller.signal.aborted && batch.length) copiesToKeep = batch;
      success = !controller.signal.aborted && issues === 0;
    } catch (error) { reportException('index', 'import', error);
      notice = text.importError;
    } finally {
      await endWork(backgroundId.current, success);
      backgroundId.current = null;
      await ad;
      if (notice) setNotice(notice);
      if (copiesToKeep.length) setKeepSource(copiesToKeep);
      subscription?.remove();
      if (retryable.length && !controller.signal.aborted) setRetryImport(retryable);
      else if (!fromFiles || controller.signal.aborted) releaseImportSources();
      importJob.current = null;
      inFlight.current = false;
      setImportProgress(undefined);
      setLoading(false);
    }
  }

  function requestSourceDeletion() {
    if (listing.status !== 'complete' || !keepSource.length || inFlight.current) return;
    const rootId = listing.rootId;
    const verified = keepSource;
    Alert.alert(text.removeOriginal, text.confirmRemoveOriginal, [
      { text: text.cancel, style: 'cancel' },
      { text: text.removeOriginal, style: 'destructive', onPress: () => {
        runOperation(async () => {
          let removed = 0;
          for (const file of verified) {
            if (await removeImportedOriginal(rootId, file.token, file.path, file.identity, file.digest)) removed++;
          }
          setKeepSource([]);
          if (!retryImport.length) releaseImportSources();
          setNotice(text.originalRemovalResult(removed, verified.length));
          return 'handled';
        });
      } },
    ]);
  }

  function requestZip(items = selected) {
    if (!items || inFlight.current) return;
    const plan = planZipSelection(items);
    if (plan.status !== 'ready') { setNotice(text.archiveFailed); return; }
    Alert.prompt(text.archiveName, undefined, [
      { text: text.cancel, style: 'cancel' },
      { text: text.compress, onPress: (name) => {
        if (!name?.trim() || inFlight.current) return;
        const entered = name.trim();
        const filename = /\.zip$/i.test(entered) ? entered : entered + '.zip';
        runArchive('compress', (signal) => createZipFile(db, plan.rootId, path, filename, plan.inputs.map((item) => ({
          path: item.path, fingerprint: item.expectedIdentity, prefix: item.archivePrefix.join('/'),
        })), signal));
      } },
    ], 'plain-text');
  }

  function requestExtract(item: ScannedEntry | LibraryMatch) {
    const target = selection(item);
    if (!target || listing.status !== 'complete' || inFlight.current || target.path.join('/') !== path.join('/')) return;
    if (!/\.zip$/i.test(item.name)) {
      const candidates = new Map(listing.entries.flatMap((entry) => (
        entry.kind === 'archive' && /\.(rar|[r-z]\d{2})$/i.test(entry.name) && entry.stableIdentity
          ? [[entry.name, { path: [...path, entry.name].join('/'), fingerprint: entry.stableIdentity }] as const]
          : []
      )));
      runArchive('extract', async (signal) => {
        const headers = await rarHeaders(target.rootId, [...candidates.values()]);
        if (signal.aborted) return 'cancelled';
        const volumes = [...candidates].map(([name, input]) => ({ name, header: headers[input.path] ?? 'unreadable' as const }));
        const requested = volumes.find(({ name }) => name === item.name);
        if (!requested) return 'unavailable';
        const group = planRarGroup(requested, volumes);
        if (group.status === 'missing') {
          showMissing(group.names);
          return 'missing';
        }
        if (group.status !== 'ready') return 'unavailable';
        const numbering = requested.header === 'standalone' ? 'standalone' :
          /\.(part)?0*1\.rar$/i.test(group.first) && !group.volumes.slice(1).some((name) => /\.[r-z]\d{2}$/i.test(name))
            ? 'numbered' : 'legacy';
        const folder = extractionFolderName(group.first, 'rar', numbering, listing.entries.map((entry) => entry.name));
        const inputs = group.volumes.flatMap((name) => candidates.get(name) ?? []);
        if (!folder || inputs.length !== group.volumes.length) return 'unavailable';
        return retainExtractedArchives(target.rootId, folder, inputs, signal, (managed) =>
          extractRarFiles(db, target.rootId, path, folder, inputs.map((input) =>
            managed.has(input.path) ? { ...input, retain: 'false' } : input), signal, showMissing));
      });
      return;
    }
    const folder = extractionFolderName(item.name, 'zip', 'standalone', listing.entries.map((entry) => entry.name));
    if (!folder) { setNotice(text.extractFailed); return; }
    const source = selectionPath(target);
    runArchive('extract', (signal) => retainExtractedArchives(target.rootId, folder,
      [{ path: source, fingerprint: target.expectedIdentity }], signal, (managed) =>
        extractZipFile(db, target.rootId, path, folder, source, target.expectedIdentity, signal, !managed.has(source))));
  }

  async function retainExtractedArchives(
    rootId: string, folder: string, sources: readonly ArchiveSource[], signal: AbortSignal,
    extract: (managed: ReadonlySet<string>) => ReturnType<typeof createZipFile>,
  ) {
    const copies = await activeImportedArchives(db, rootId, sources);
    const result = await extract(new Set(copies.map(({ source }) => source.path)));
    if (result !== 'committed' || !copies.length) return result;
    if (signal.aborted) return 'pending' as const;
    const indexedParent = await readAndIndex(db, path, rootId);
    if (!indexedParent.indexed) return 'pending' as const;
    const destination = [...path, folder];
    const moved = await moveIndexedFiles(db, copies.map(({ selection }) => selection), destination);
    if (moved.pending || moved.committed !== copies.length) return 'pending' as const;
    setArchiveDisposition({ rootId, sources: copies.map(({ selection, source }) => ({
      path: [...destination, selection.name].join('/'), fingerprint: source.fingerprint,
    })) });
    return result;
  }

  function requestArchiveTrash() {
    const eligible = archiveDisposition;
    if (!eligible || listing.status !== 'complete' || listing.rootId !== eligible.rootId || inFlight.current) return;
    Alert.alert(text.archiveToTrash, text.archiveToTrashExplanation, [
      { text: text.cancel, style: 'cancel' },
      { text: text.archiveToTrash, style: 'destructive', onPress: () => {
        runOperation(async () => {
          const result = await retireArchives(db, eligible.rootId, eligible.sources);
          if (result === 'blocked' || result === 'pending') return result;
          setArchiveDisposition(undefined);
          if (result === 'partial') return 'partial';
          setNotice(text.archiveTrashed);
          return 'handled';
        });
      } },
    ]);
  }

  function requestTrash(entries: readonly ZipSelection[]) {
    if (!entries.length || inFlight.current) return;
    if (!deletePreferenceReady) { setNotice(text.trashBlocked); return; }
    setTrashConfirmationEntries(entries);
  }

  function cancelTrashConfirmation() {
    setTrashConfirmationEntries(null);
  }

  async function confirmTrashConfirmation() {
    const entries = trashConfirmationEntries;
    const plan = entries && planTrashSelection(entries);
    if (!entries || !plan || inFlight.current) return;
    setTrashConfirmationEntries(null);
    inFlight.current = true;
    setLoading(true);
    setNotice('');
    try {
      const itemIDs: string[] = [];
      for (const item of plan.items) {
        const row = await db.getFirstAsync<{ id: string }>(
          `SELECT id FROM items WHERE root_id = ? AND relative_path = ?
           AND provider_id = ? AND kind = ? AND state = 'active';`,
          plan.rootId, item.originalPath, item.expectedIdentity, item.kind,
        );
        if (!row) { setNotice(text.trashBlocked); return; }
        itemIDs.push(row.id);
      }
      const moved = await trashSelected(db, entries);
      if (moved === 'blocked' || moved === 'pending') { setNotice(text.trashBlocked); return; }

      let complete = moved === 'committed';
      if (permanentDelete) {
        for (const itemID of itemIDs) {
          const row = await db.getFirstAsync<{ id: string }>(
            'SELECT id FROM trash WHERE root_id = ? AND item_id = ? AND state IN (\'held\', \'purge_pending\');',
            plan.rootId, itemID,
          );
          if (!row || !await purgeTrashEntry(db, plan.rootId, row.id, true)) complete = false;
        }
      }
      const refreshed = await readAndIndex(db, path, plan.rootId);
      setListing(refreshed.listing);
      setIndexed(refreshed.indexed);
      onRefreshed(refreshed);
      setRecoveryPending(refreshed.recoveryPending);
      if (complete) setSelected(null);
      else setNotice(permanentDelete ? text.purgeFailed : text.trashBlocked);
    } catch (error) {
      reportException('index', 'confirmDelete', error);
      setNotice(permanentDelete ? text.purgeFailed : text.trashBlocked);
      setIndexed(false);
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }

  function restoreHere() {
    if (!restoringTrash.length || !indexed || listing.status !== 'complete' || inFlight.current) return;
    const rootId = listing.rootId;
    runOperation(async () => {
      const wanted = new Set(restoringTrash);
      const sources = (await listTrash(db, rootId)).filter((entry) => wanted.has(entry.id));
      let restored = 0;
      for (const entry of sources) {
        if (await restoreTrash(db, rootId, entry, path) === 'committed') restored++;
      }
      clearRestoringTrash();
      if (restored !== wanted.size) setNotice(text.restoreFailed);
      return restored ? 'committed' : 'handled';
    });
  }

  function showMissing(names: Iterable<string>) {
    missingVolumes.current = names[Symbol.iterator]();
    setMissingNames([]);
    loadMoreMissing();
  }

  function loadMoreMissing() {
    const iterator = missingVolumes.current;
    if (!iterator) return;
    const page: string[] = [];
    for (let index = 0; index < 20; index++) {
      const next = iterator.next();
      if (next.done) {
        missingVolumes.current = null;
        break;
      }
      page.push(next.value);
    }
    setMoreMissing(!!missingVolumes.current);
    setMissingNames((shown) => [...shown, ...page]);
  }

  function runArchive(mode: 'compress' | 'extract', work: (signal: AbortSignal) => ReturnType<typeof createZipFile>) {
    const controller = new AbortController();
    archiveJob.current = controller;
    missingVolumes.current = null;
    setMissingNames([]);
    setMoreMissing(false);
    runOperation(async () => {
      let progress: ReturnType<typeof watchArchiveProgress>;
      let success = false;
      let ad: Promise<void> = Promise.resolve();
      let notice = '';
      try {
        backgroundId.current = await beginWork(mode, text[mode], text.backgroundProcessing, controller);
        ad = offerAd(mode);
        setZipProgress({ mode, percent: 0 });
        progress = watchArchiveProgress(({ completed, total }) => {
          if (total > 0) {
            const percent = Math.min(100, Math.round(completed * 100 / total));
            setZipProgress({ mode, percent });
            updateWork(backgroundId.current, percent);
          }
        });
        const outcome = await work(controller.signal);
        success = outcome === 'committed';
        if (success) updateWork(backgroundId.current, 100);
        if (outcome === 'committed') return 'committed';
        if (outcome === 'pending') return 'pending';
        const reason = failureMessageKey(outcome);
        notice = outcome === 'cancelled' ? text.archiveCancelled
          : reason ? text[reason] : mode === 'compress' ? text.archiveFailed : text.extractFailed;
        return 'handled';
      } finally {
        await endWork(backgroundId.current, success);
        backgroundId.current = null;
        await ad;
        if (notice) setNotice(notice);
        progress?.remove();
        setZipProgress(undefined);
        archiveJob.current = null;
      }
    });
  }

  function runOperation(
    perform: () => Promise<'committed' | 'partial' | 'blocked' | 'pending' | 'handled'>,
    blockedNotice = text.renameBlocked,
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setNotice('');
    void (async () => {
      try {
        const result = await perform();
        if (result === 'blocked') setNotice(blockedNotice);
        if (result === 'pending') {
          setNotice(text.renamePending);
          setMoving(null);
          setIndexed(false);
        }
        if (result === 'partial') setNotice(text.skippedMove);
        if (result === 'committed' || result === 'partial') {
          setMoving(null);
          setSelected(null);
          const refreshed = await readAndIndex(db, path);
          setListing(refreshed.listing);
          setIndexed(refreshed.indexed);
          onRefreshed(refreshed);
          setRecoveryPending(refreshed.recoveryPending);
        }
      } catch (error) { reportException('index', 'moveOrRename', error);
        setNotice(text.renamePending);
        setIndexed(false);
        setMoving(null);
      } finally {
        inFlight.current = false;
        setLoading(false);
      }
    })();
  }

  function runChange(entries: readonly MoveSelection[], nextName?: string) {
    runOperation(async () => {
      const destination = nextName !== undefined && entries.length === 1 ? entries[0].path : path;
      const result = await moveIndexedFiles(db, entries, destination, nextName);
      if (result.pending) return 'pending';
      if (!result.committed) return 'blocked';
      if (result.blocked) setNotice(text.skippedMove + ' ' + result.blocked);
      return 'committed';
    });
  }

  function toggleSelection(item: ScannedEntry | LibraryMatch) {
    const entry = selection(item);
    if (!entry) return;
    const relative = selectionPath(entry);
    setSelected((current) => {
      const list = current ?? [];
      return list.some((candidate) => selectionPath(candidate) === relative)
        ? list.filter((candidate) => selectionPath(candidate) !== relative)
        : [...list, entry];
    });
  }

  function requestFolder() {
    if (listing.status !== 'complete' || !indexed) return;
    const { rootId } = listing;
    Alert.prompt(text.createFolder, undefined, [
      { text: text.cancel, style: 'cancel' },
      { text: text.createFolder, onPress: (value) => {
        if (value) runOperation(() => createIndexedFolder(db, rootId, path, value));
      } },
    ], 'plain-text');
  }

  function requestRename(item: ScannedEntry | LibraryMatch) {
    const source = selection(item);
    if (!source || inFlight.current) return;
    Alert.prompt(text.rename, undefined, [
      { text: text.cancel, style: 'cancel' },
      { text: text.rename, onPress: (value) => { if (value) runChange([source], value); } },
    ], 'plain-text', item.name);
  }

  return { importFiles, requestSourceDeletion, requestZip, requestExtract, requestArchiveTrash, requestTrash,
    trashConfirmationEntries, permanentDelete, deletePreferenceReady, deletePreferenceSaving,
    updatePermanentDelete, cancelTrashConfirmation, confirmTrashConfirmation,
    restoreHere, loadMoreMissing, runChange, toggleSelection, requestFolder, requestRename,
    importJob, importProgress, zipProgress, archiveJob, missingNames, moreMissing, archiveDisposition,
    retryImport, setRetryImport, keepSource, setKeepSource };
}
