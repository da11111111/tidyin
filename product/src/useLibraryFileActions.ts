import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Alert } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { readSetting, saveSetting } from './database';
import { reportDiagnostic, reportException } from './diagnostics';
import { readAndIndex } from './libraryRefresh';
import { beginWork, endWork, updateWork } from './backgroundWork';
import { overallPercent } from './importPercent';
import { adTrigger } from './monetization';
import { createZipFile, extractRarFiles, extractZipFile, importPickedFile, type ImportedCopy } from './importFiles';
import { extractionFolderName } from './archiveDestination';
import { retireAfterVerifiedExtraction } from './archiveExtractionCompletion';
import { createIndexedFolder, moveIndexedFiles } from './libraryIndex';
import type { useLabels } from './labels';
import { canRetryImport, failureMessageKey } from './operationFailures';
import { selectionPath, type MoveSelection } from './moveSelection';
import { isNetworkRoot, pickImportFiles, rarHeaders, releaseImportSources, removeImportedOriginal, cancelArchive, cancelImport,
  watchArchiveProgress, watchImportProgress, type DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import { planZipSelection, type ZipSelection } from './zipSelection';
import { planRarGroup } from './rarVolumes';
import type { TaskStatus } from './statusSummary';
import { listTrash, purgeTrashEntry, restoreTrash, trashSelected } from './trash';
import { sameEntryIdentity } from './fileIdentity';
import { planTrashSelection } from './trashPlan';
import { directoryBackgroundRefresh } from './directoryBackgroundRefresh';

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
  /** A file the app has just made, so the screen can point it out. */
  onCreated: (folder: readonly string[], name: string) => void;
  setLeavingPaths: (paths: ReadonlySet<string> | null) => void;
  setRecoveryPending: (value: boolean) => void;
  setLoading: (value: boolean) => void;
  setNotice: (value: string) => void;
  succeed: () => void;
};

export function useLibraryFileActions(context: FileActionContext) {
  const { db, text, path, listing, indexed, restoringTrash, clearRestoringTrash, inFlight, selected, selection,
    setSelected, setMoving, setListing, setIndexed, onRefreshed, setRecoveryPending, setLoading, setNotice, succeed, onCreated, setLeavingPaths } = context;
  const importJob = useRef<AbortController | null>(null);
  const [importProgress, setImportProgress] = useState<{ file: number; count: number; percent: number }>();
  const [zipProgress, setZipProgress] = useState<{ mode: 'compress' | 'extract'; percent: number }>();
  const archiveJob = useRef<AbortController | null>(null);
  const backgroundId = useRef<string | null>(null);
  const missingVolumes = useRef<Iterator<string> | null>(null);
  const [missingNames, setMissingNames] = useState<string[]>([]);
  const [moreMissing, setMoreMissing] = useState(false);
  const [trashConfirmationEntries, setTrashConfirmationEntries] = useState<readonly ZipSelection[] | null>(null);
  const [permanentDelete, setPermanentDelete] = useState(false);
  const [deletePreferenceReady, setDeletePreferenceReady] = useState(false);
  const [deletePreferenceSaving, setDeletePreferenceSaving] = useState(false);
  const [networkDelete, setNetworkDelete] = useState(false);
  const [retryImport, setRetryImport] = useState<Awaited<ReturnType<typeof pickImportFiles>>>([]);
  const [keepSource, setKeepSource] = useState<readonly ImportedCopy[]>([]);

  const [outcome, setOutcome] = useState<{ kind: 'done' | 'failed'; title: string; detail: string }>();
  const archiveWarning = useRef('');

  // A plain success disappears by itself; one that still offers an action stays.
  useEffect(() => {
    if (outcome?.kind !== 'done' || keepSource.length) return;
    const timer = setTimeout(() => setOutcome(undefined), 2000);
    return () => clearTimeout(timer);
  }, [outcome, keepSource.length]);

  function failTask(title: string, detail = '') {
    setOutcome({ kind: 'failed', title, detail });
  }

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
    directoryBackgroundRefresh.cancel();
    const rootId = listing.rootId;
    const controller = new AbortController();
    importJob.current = controller;
    inFlight.current = true;
    setLoading(true);
    setNotice('');
    setOutcome(undefined);
    setRetryImport([]);
    setKeepSource([]);
    if (!retrying) releaseImportSources();
    let subscription: ReturnType<typeof watchImportProgress>;
    let success = false;
    let ad: Promise<void> = Promise.resolve();
    let failure: { title: string; detail: string } | undefined;
    let completed = false;
    let copiesToKeep: ImportedCopy[] = [];
    const retryable: Awaited<ReturnType<typeof pickImportFiles>> = [];
    try {
      const selectedFiles = await pick();
      if (selectedFiles.length) {
        backgroundId.current = await beginWork('import', text.importTitle, text.backgroundProcessing, controller);
        ad = adTrigger('import');
      }
      let saved = 0;
      let issues = 0;
      const reasons = new Set<NonNullable<ReturnType<typeof failureMessageKey>>>();
      const batch: ImportedCopy[] = [];
      for (const [index, file] of selectedFiles.entries()) {
        if (controller.signal.aborted) break;
        const progress = { file: index + 1, count: selectedFiles.length, percent: overallPercent(index, selectedFiles.length, 0) };
        setImportProgress(progress);
        subscription = watchImportProgress(({ id, copied, total }) => {
          if (id === file.id && total > 0) {
            setImportProgress({ ...progress, percent: overallPercent(index, selectedFiles.length, copied / total) });
            updateWork(backgroundId.current, (index + copied / total) / selectedFiles.length * 100);
          }
        });
        const result = await importPickedFile(db, rootId, path, file, controller.signal, batch);
        updateWork(backgroundId.current, (index + 1) / selectedFiles.length * 100);
        subscription?.remove();
        subscription = undefined;
        if (result === 'committed') saved++;
        else if (result !== 'cancelled' && result !== 'skipped') {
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
        completed = !controller.signal.aborted && issues === 0;
        if (issues) failure = {
          title: saved ? text.partialAddFailed(selectedFiles.length, issues) : text.addFailed,
          detail: [...reasons].map((key) => text[key]).join('\n'),
        };
      }
      if (fromFiles && !controller.signal.aborted && batch.length) copiesToKeep = batch;
      success = !controller.signal.aborted && issues === 0;
    } catch (error) { reportException('index', 'import', error);
      failure = { title: text.addFailed, detail: text.importError };
    } finally {
      await endWork(backgroundId.current, success);
      backgroundId.current = null;
      await ad;
      if (failure) failTask(failure.title, failure.detail);
      else if (completed) setOutcome({ kind: 'done', title: text.backgroundOrganized, detail: '' });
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
          const result = text.originalRemovalResult(removed, verified.length);
          if (removed === verified.length) setOutcome({ kind: 'done', title: result, detail: '' });
          else failTask(text.attention, result);
          return 'handled';
        });
      } },
    ]);
  }

  function requestZip(items = selected) {
    if (!items || inFlight.current) return;
    const plan = planZipSelection(items, path);
    if (plan.status !== 'ready') { failTask(text.compressFailed, text.archiveFailed); return; }
    Alert.prompt(text.archiveName, text.compressRemovesSources, [
      { text: text.cancel, style: 'cancel' },
      { text: text.compress, onPress: (name) => {
        if (!name?.trim() || inFlight.current) return;
        const entered = name.trim();
        const filename = /\.zip$/i.test(entered) ? entered : entered + '.zip';
        runArchive('compress', async (signal) => {
          const result = await createZipFile(db, plan.rootId, path, filename, plan.inputs.map((item) => ({
            path: item.path, fingerprint: item.expectedIdentity, prefix: item.archivePrefix.join('/'),
          })), signal);
          const retirement = await retireAfterVerifiedExtraction(result, signal, () => retireSources(items),
            (error) => reportException('archive', 'retireCompressedSources', error));
          if (retirement === 'partial') archiveWarning.current = text.compressSourcePartial;
          else if (retirement === 'blocked') archiveWarning.current = text.compressSourceKept;
          else if (retirement === 'pending') archiveWarning.current = text.compressSourcePending;
          if (result === 'committed') onCreated(path, filename);
          return result;
        });
      } },
    ], 'plain-text');
  }

  function requestExtract(item: ScannedEntry | LibraryMatch) {
    const target = selection(item);
    if (!target || target.kind !== 'archive' || listing.status !== 'complete' || inFlight.current
        || target.path.join('/') !== path.join('/')) return;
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
        const sources: ZipSelection[] = inputs.map((input, index) => ({
          rootId: target.rootId, path, name: group.volumes[index], expectedIdentity: input.fingerprint, kind: 'archive',
        }));
        return finishExtraction(() => extractRarFiles(db, target.rootId, path, folder,
          inputs.map((input) => ({ ...input, retain: 'false' })), signal, showMissing), sources, signal);
      });
      return;
    }
    const folder = extractionFolderName(item.name, 'zip', 'standalone', listing.entries.map((entry) => entry.name));
    if (!folder) { failTask(text.extractFailedTitle, text.extractFailed); return; }
    const source = selectionPath(target);
    runArchive('extract', (signal) => finishExtraction(() =>
      extractZipFile(db, target.rootId, path, folder, source, target.expectedIdentity, signal, false), [target], signal));
  }

  async function finishExtraction(
    extract: () => ReturnType<typeof createZipFile>, sources: readonly ZipSelection[], signal: AbortSignal,
  ) {
    const result = await extract();
    const retirement = await retireAfterVerifiedExtraction(result, signal, () => retireSources(sources),
      (error) => reportException('archive', 'retireExtractedSources', error));
    if (retirement === 'partial') archiveWarning.current = text.archiveSourcePartial;
    else if (retirement === 'blocked') archiveWarning.current = text.archiveSourceKept;
    else if (retirement === 'pending') archiveWarning.current = text.archiveSourcePending;
    return result;
  }

  // Over the network nothing is kept: move into the app's folder, then remove for good.
  async function retireSources(sources: readonly ZipSelection[]) {
    const rootId = sources[0]?.rootId;
    if (!rootId || !await isNetworkRoot(rootId)) return trashSelected(db, sources);
    const itemIDs: string[] = [];
    for (const source of sources) {
      const row = await db.getFirstAsync<{ id: string }>(
        "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND state = 'active';",
        rootId, selectionPath(source),
      );
      if (row) itemIDs.push(row.id);
    }
    const moved = await trashSelected(db, sources);
    if (moved !== 'committed') return moved;
    return await purgeItems(rootId, itemIDs) ? moved : 'partial';
  }

  async function purgeItems(rootId: string, itemIDs: readonly string[]) {
    let complete = true;
    for (const itemID of itemIDs) {
      const row = await db.getFirstAsync<{ id: string }>(
        'SELECT id FROM trash WHERE root_id = ? AND item_id = ? AND state IN (\'held\', \'purge_pending\');',
        rootId, itemID,
      );
      if (!row || !await purgeTrashEntry(db, rootId, row.id, true)) complete = false;
    }
    return complete;
  }

  function requestTrash(entries: readonly ZipSelection[]) {
    if (!entries.length || inFlight.current) return;
    if (!deletePreferenceReady) { setNotice(text.trashBlocked); return; }
    // The dialog opens only once we know whether this folder can keep a copy.
    void isNetworkRoot(entries[0].rootId).then((network) => {
      setNetworkDelete(network);
      setTrashConfirmationEntries(entries);
    });
  }

  function cancelTrashConfirmation() {
    setTrashConfirmationEntries(null);
  }

  async function confirmTrashConfirmation() {
    const entries = trashConfirmationEntries;
    const plan = entries && planTrashSelection(entries);
    if (!entries || !plan || inFlight.current) { reportDiagnostic('trash', !plan ? 'selectionRejected' : 'busy'); return; }
    directoryBackgroundRefresh.cancel();
    setTrashConfirmationEntries(null);
    inFlight.current = true;
    setLoading(true);
    setNotice('');
    try {
      const itemIDs: string[] = [];
      const selections: ZipSelection[] = [];
      for (const item of plan.items) {
        const row = await db.getFirstAsync<{ id: string; identity: string | null }>(
          `SELECT id, provider_id AS identity FROM items WHERE root_id = ? AND relative_path = ?
           AND kind = ? AND state = 'active';`,
          plan.rootId, item.originalPath, item.kind,
        );
        if (!row) { reportDiagnostic('trash', 'selectedRowMissing'); setNotice(text.trashBlocked); return; }
        // The list may hold the number this file had before SMB gave it a new one.
        if (!row.identity || !sameEntryIdentity(row.identity, item.expectedIdentity ?? null)) {
          reportDiagnostic('trash', 'selectedIdentityChanged'); setNotice(text.trashBlocked); return;
        }
        itemIDs.push(row.id);
        selections.push({ ...item, kind: item.kind as ZipSelection['kind'], expectedIdentity: row.identity });
      }
      // All of them leave the screen at once; a share can only move them one after another.
      setLeavingPaths(new Set(plan.items.map((item) => item.originalPath)));
      const moved = await trashSelected(db, selections);
      if (moved === 'blocked' || moved === 'pending') { setNotice(text.trashBlocked); return; }

      let complete = moved === 'committed';
      const permanent = networkDelete || permanentDelete;
      if (permanent && !await purgeItems(plan.rootId, itemIDs)) complete = false;
      const refreshed = await readAndIndex(db, path, plan.rootId);
      setListing(refreshed.listing);
      setIndexed(refreshed.indexed);
      onRefreshed(refreshed);
      setRecoveryPending(refreshed.recoveryPending);
      if (complete) {
        setSelected(null);
        succeed();
      }
      else setNotice(permanent ? text.purgeFailed : text.trashBlocked);
    } catch (error) {
      reportException('index', 'confirmDelete', error);
      setNotice(permanentDelete ? text.purgeFailed : text.trashBlocked);
      setIndexed(false);
    } finally {
      setLeavingPaths(null);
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
      else succeed();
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
    setOutcome(undefined);
    archiveWarning.current = '';
    const failedTitle = mode === 'compress' ? text.compressFailed : text.extractFailedTitle;
    runOperation(async () => {
      let progress: ReturnType<typeof watchArchiveProgress>;
      let success = false;
      let ad: Promise<void> = Promise.resolve();
      let failure: { title: string; detail: string } | undefined;
      try {
        backgroundId.current = await beginWork(mode, text[mode], text.backgroundProcessing, controller);
        ad = adTrigger(mode);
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
        if (success) {
          setSelected(null);
          updateWork(backgroundId.current, 100);
        }
        if (outcome === 'committed') {
          if (archiveWarning.current) failure = { title: text.attention, detail: archiveWarning.current };
          return 'committed';
        }
        if (outcome === 'pending') {
          failure = { title: failedTitle, detail: text.renamePending };
          return 'pending';
        }
        const reason = failureMessageKey(outcome);
        if (outcome !== 'cancelled') {
          failure = { title: failedTitle,
            detail: reason ? text[reason] : mode === 'compress' ? text.archiveFailed : text.extractFailed };
        }
        return 'handled';
      } catch (error) {
        reportException('archive', mode, error);
        failure = { title: failedTitle, detail: text.renamePending };
        setIndexed(false);
        return 'handled';
      } finally {
        await endWork(backgroundId.current, success);
        backgroundId.current = null;
        await ad;
        if (failure) failTask(failure.title, failure.detail);
        else if (success) setOutcome({ kind: 'done', title: text.backgroundOrganized, detail: '' });
        progress?.remove();
        setZipProgress(undefined);
        archiveJob.current = null;
      }
    }, text.renameBlocked, '');
  }

  function runOperation(
    perform: () => Promise<'committed' | 'partial' | 'blocked' | 'pending' | 'handled'>,
    blockedNotice = text.renameBlocked, pendingNotice = text.renamePending,
  ) {
    if (inFlight.current) return;
    directoryBackgroundRefresh.cancel();
    inFlight.current = true;
    setLoading(true);
    setNotice('');
    void (async () => {
      try {
        const result = await perform();
        if (result === 'blocked') setNotice(blockedNotice);
        if (result === 'pending') {
          if (pendingNotice) setNotice(pendingNotice);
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
        setLeavingPaths(null);
        inFlight.current = false;
        setLoading(false);
      }
    })();
  }

  function runChange(entries: readonly MoveSelection[], nextName?: string, target: readonly string[] = path) {
    runOperation(async () => {
      const destination = nextName !== undefined && entries.length === 1 ? entries[0].path : target;
      // Moved entries all leave the screen at once, as deleted ones do. A renamed one stays.
      if (nextName === undefined) setLeavingPaths(new Set(entries.map(selectionPath)));
      const result = await moveIndexedFiles(db, entries, destination, nextName);
      if (result.pending) return 'pending';
      if (!result.committed) return 'blocked';
      if (result.blocked) setNotice(text.skippedMove + ' ' + result.blocked);
      // A renamed entry shows its new name; only a move needs saying.
      if (nextName === undefined && !result.blocked) succeed();
      return 'committed';
    });
  }

  function toggleSelection(item: ScannedEntry | LibraryMatch) {
    const entry = selection(item);
    if (!entry) return;
    directoryBackgroundRefresh.cancel();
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
        if (value) runOperation(async () => {
          const result = await createIndexedFolder(db, rootId, path, value);
          if (result === 'committed') succeed();
          return result;
        });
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

  function resetTask() {
    setOutcome(undefined);
    setRetryImport([]);
    setKeepSource([]);
    setMissingNames([]);
    setMoreMissing(false);
    releaseImportSources();
  }

  const cancel = (stop: () => void) => [{ label: text.cancel, onPress: stop }];
  const task: TaskStatus | undefined = importProgress ? {
    kind: 'running', label: text.taskImporting, title: text.taskImporting, percent: importProgress.percent,
    detail: text.importProgress(importProgress.file, importProgress.count, importProgress.percent),
    actions: cancel(() => { importJob.current?.abort(); cancelImport(); }),
  } : zipProgress ? {
    kind: 'running', percent: zipProgress.percent,
    label: zipProgress.mode === 'compress' ? text.taskCompressing : text.taskExtracting,
    title: zipProgress.mode === 'compress' ? text.taskCompressing : text.taskExtracting,
    detail: (zipProgress.mode === 'compress' ? text.compressProgress : text.extractProgress)(zipProgress.percent),
    actions: cancel(() => { archiveJob.current?.abort(); cancelArchive(); }),
  } : outcome?.kind === 'done' ? {
    kind: 'done', title: outcome.title,
    actions: keepSource.length ? [{ label: text.removeOriginal, onPress: requestSourceDeletion },
      { label: text.close, onPress: resetTask }] : [],
  } : outcome && {
    kind: 'failed', failure: {
      key: 'task', title: outcome.title, dismiss: resetTask,
      detail: [outcome.detail, ...missingNames].filter(Boolean).join('\n'),
      actions: [
        ...(moreMissing ? [{ label: text.more, onPress: loadMoreMissing }] : []),
        ...(retryImport.length ? [{ label: text.tryAgain, primary: true,
          onPress: () => { void importFiles(async () => retryImport, true); } }] : []),
        ...(keepSource.length ? [{ label: text.removeOriginal, onPress: requestSourceDeletion }] : []),
      ],
    },
  };

  return { task, resetTask, importFiles, requestZip, requestExtract, requestTrash,
    trashConfirmationEntries, permanentDelete, networkDelete, deletePreferenceReady, deletePreferenceSaving,
    updatePermanentDelete, cancelTrashConfirmation, confirmTrashConfirmation,
    restoreHere, runChange, toggleSelection, requestFolder, requestRename };
}
