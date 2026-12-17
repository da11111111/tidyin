import { reportException } from '../src/diagnostics.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { ActionSheetIOS, ActivityIndicator, Alert, Button, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { LibraryPreview } from '../src/LibraryPreview';
import { beginWork, endWork, updateWork } from '../src/backgroundWork';
import { offerAd } from '../src/monetization';
import { createZipFile, extractRarFiles, extractZipFile, importPickedFile, reconcileImports, type ImportedCopy } from '../src/importFiles';
import { extractionFolderName } from '../src/archiveDestination';
import { activeImportedArchives, readPublicDirectory, retireArchives } from '../src/archiveDisposal';
import type { ArchiveSource } from '../src/archiveRetention';
import { readSetting, saveSetting } from '../src/database';
import { addIndexedDates, checkInterruptedMoves, createIndexedFolder, indexListing, moveIndexedFiles } from '../src/libraryIndex';
import { descendantMedia, type VisibleMedia } from '../src/descendantMedia';
import { useLabels } from '../src/labels';
import { IconButton, ui } from '../src/ui';
import { useLanguage } from '../src/language';
import { canRetryImport, failureMessageKey } from '../src/operationFailures';
import { filterVisible, listVisible, type ListingOrder, type SortField } from '../src/libraryOrder';
import { favoriteIndexedEntry, resetAlbumCover, saveAlbumCover } from '../src/mediaIndex';
import { openLibraryMedia, type LibraryMedia } from '../src/openLibraryMedia';
import { buildMoveTargets, selectionPath, type MoveSelection } from '../src/moveSelection';
import {
  cancelArchive, cancelImport, descendantAccessibilityLabel, getCoverImage, pickImportFiles, pickImportPhotos,
  rarHeaders, readDirectory, releaseImportSources, removeImportedOriginal, selectRoot, watchArchiveProgress, watchImportProgress,
  type DirectoryListing,
} from '../src/rootFiles';
import type { FileKind, ScannedEntry } from '../src/scanPlan';
import { searchLibrary, type LibraryMatch } from '../src/searchLibrary';
import { planZipSelection, type ZipSelection } from '../src/zipSelection';
import { planRarGroup } from '../src/rarVolumes';
import { listTrash, reconcileTrashRestores, restoreTrash, trashSelected } from '../src/trash';

async function readAndIndex(db: SQLiteDatabase, path: readonly string[], expectedRoot?: string) {
  let listing = await readPublicDirectory(db, path);
  if (expectedRoot && listing.status === 'complete' && listing.rootId !== expectedRoot) {
    return { listing, indexed: false, recoveryPending: false };
  }
  let importRecoveryPending = false;
  if (listing.status === 'complete') {
    try { await reconcileImports(db, listing.rootId); }
    catch (error) { reportException('index', 'reconcileImports', error); importRecoveryPending = true; }
  }
  const recoveryPending = listing.status === 'complete'
    && (importRecoveryPending
      || !await checkInterruptedMoves(db, listing.rootId).catch((error) => { reportException('index', 'checkInterruptedMoves', error); return false; })
      || !await reconcileTrashRestores(db, listing.rootId).catch((error) => { reportException('index', 'reconcileTrashRestores', error); return false; }));
  const indexed = listing.status === 'complete' && !recoveryPending
    && await indexListing(db, listing, path).catch((error) => { reportException('index', 'indexListing', error); return false; });
  if (indexed && listing.status === 'complete') listing = await addIndexedDates(db, listing, path).catch((error) => { reportException('index', 'addIndexedDates', error); return listing; });
  return { listing, indexed, recoveryPending };
}

type ExpandedListing = {
  source: DirectoryListing;
  order: ListingOrder;
  entries: VisibleMedia[];
  editable: ReadonlySet<string>;
  partial: boolean;
  complete: boolean;
};

const layoutChoices = [1, 2, 3, 4] as const;
const aspectRatios = { 1: undefined, 2: 1.82, 3: 1.48, 4: 1 };

export default function Library() {
  const db = useSQLiteContext();
  const router = useRouter();
  const params = useLocalSearchParams<{ restoreTrash?: string; chooseRoot?: string; openFolder?: string }>();
  const restoringTrash = typeof params.restoreTrash === 'string' && /^[a-f0-9,]+$/.test(params.restoreTrash)
    ? params.restoreTrash.split(',') : [];
  const text = useLabels();
  const { language } = useLanguage();
  const { colors, dark } = useTheme();
  const { width } = useWindowDimensions();
  const [columns, setColumns] = useState<(typeof layoutChoices)[number]>(3);
  const [coverRevision, setCoverRevision] = useState(0);
  const [path, setPath] = useState<readonly string[]>([]);
  const focusPath = useRef<readonly string[]>([]);
  const firstFocus = useRef(true);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [globalMatches, setGlobalMatches] = useState<LibraryMatch[] | null>(null);
  const [searching, setSearching] = useState(false);
  const search = useRef<AbortController | null>(null);
  const [filter, setFilter] = useState<FileKind | 'all'>('all');
  const [order, setOrder] = useState<ListingOrder>({ field: 'addedAt', descending: true, foldersFirst: true });
  const [showDescendants, setShowDescendants] = useState(false);
  const [expanded, setExpanded] = useState<ExpandedListing | null>(null);
  const [listing, setListing] = useState<DirectoryListing>({ status: 'unselected' });
  const [loading, setLoading] = useState(true);
  const [selectionFailed, setSelectionFailed] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [moving, setMoving] = useState<readonly MoveSelection[] | null>(null);
  const [selected, setSelected] = useState<readonly ZipSelection[] | null>(null);
  const inFlight = useRef(false);
  const importJob = useRef<AbortController | null>(null);
  const [importProgress, setImportProgress] = useState<{ file: number; count: number; percent: number }>();
  const [zipProgress, setZipProgress] = useState<{ mode: 'compress' | 'extract'; percent: number }>();
  const archiveJob = useRef<AbortController | null>(null);
  const backgroundId = useRef<string | null>(null);
  const missingVolumes = useRef<Iterator<string> | null>(null);
  const [missingNames, setMissingNames] = useState<string[]>([]);
  const [moreMissing, setMoreMissing] = useState(false);
  const [archiveDisposition, setArchiveDisposition] = useState<{ rootId: string; sources: ArchiveSource[] }>();
  const [retryImport, setRetryImport] = useState<Awaited<ReturnType<typeof pickImportFiles>>>([]);
  const [keepSource, setKeepSource] = useState<readonly ImportedCopy[]>([]);
  const currentColumns = moving ? 1 : columns;

  useEffect(() => {
    let active = true;
    void readSetting(db, 'libraryColumns').then((value) => {
      const saved = layoutChoices.find((choice) => choice === value);
      if (active && saved) setColumns(saved);
    }).catch((error) => { reportException('index', 'readLayout', error);});
    return () => { active = false; };
  }, [db]);

  function chooseLayout() {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [text.listLayout, ...layoutChoices.slice(1).map((choice) => text.gridColumns(choice)), text.cancel],
      cancelButtonIndex: layoutChoices.length,
    }, (choice) => {
      const next = layoutChoices[choice];
      if (!next) return;
      void saveSetting(db, 'libraryColumns', next).then(() => setColumns(next)).catch((error) => { reportException('index', 'saveLayout', error); return setNotice(text.saveError); });
    });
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

  const load = useCallback(async (segments: readonly string[], selecting = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRetryImport([]);
    setKeepSource([]);
    releaseImportSources();
    setLoading(true);
    setSelectionFailed(false);
    setNotice('');
    try {
      if (selecting && !await selectRoot()) return;
      if (selecting) setSelected(null);
      const next = await readAndIndex(db, segments);
      focusPath.current = segments;
      setPath(segments);
      setQuery('');
      setGlobalMatches(null);
      setShowDescendants(false);
      setListing(next.listing);
      setIndexed(next.indexed);
      setRecoveryPending(next.recoveryPending);
    } catch (error) { reportException('index', 'refresh', error);
      if (selecting) setSelectionFailed(true);
      else {
        setIndexed(false);
        setListing({ status: 'incomplete' });
      }
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [db]);

  useEffect(() => {
    if (params.chooseRoot !== '1') return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      router.setParams({ chooseRoot: undefined });
      void load([], true);
    });
    return () => { active = false; };
  }, [params.chooseRoot, load, router]);

  useEffect(() => {
    if (typeof params.openFolder !== 'string') return;
    const segments = params.openFolder.split('/');
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      router.setParams({ openFolder: undefined });
      if (segments.every((part) => part && part !== '.' && part !== '..' && !part.includes('\0'))) {
        void load(segments);
      } else setNotice(text.folderUnavailable);
    });
    return () => { active = false; };
  }, [params.openFolder, load, router, text.folderUnavailable]);

  useFocusEffect(useCallback(() => {
    if (firstFocus.current) { firstFocus.current = false; return; }
    if (inFlight.current) return;
    let active = true;
    const opened = focusPath.current;
    void readAndIndex(db, opened).then((next) => {
      if (!active || inFlight.current || focusPath.current !== opened) return;
      setListing(next.listing);
      setIndexed(next.indexed);
      setRecoveryPending(next.recoveryPending);
    }).catch((error) => {
      reportException('index', 'focusRefresh', error);
      if (active) { setIndexed(false); setRecoveryPending(true); }
    });
    return () => { active = false; };
  }, [db]));

  useEffect(() => {
    let active = true;
    readAndIndex(db, []).then(
      (next) => {
        if (active) {
          setListing(next.listing);
          setIndexed(next.indexed);
          setRecoveryPending(next.recoveryPending);
        }
      },
      () => { if (active) setListing({ status: 'incomplete' }); },
    ).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [db]);

  const expand = showDescendants && path.length > 0 && !moving && !globalMatches;
  const currentTree = expand && expanded?.source === listing && expanded.order === order ? expanded : null;
  const expanding = expand && !currentTree?.complete;

  useEffect(() => {
    if (!expand || listing.status !== 'complete') return;
    const controller = new AbortController();
    const { signal } = controller;
    const editable = new Set<string>();
    if (indexed) editable.add(path.join('/'));
    async function scan(source: Extract<DirectoryListing, { status: 'complete' }>) {
      let entries: VisibleMedia[] = [];
      let partial = false;
      const publish = (complete: boolean) => {
        if (!signal.aborted) setExpanded({ source, order, entries, partial, complete, editable: new Set(editable) });
      };
      try {
        for await (const batch of descendantMedia(async (folderPath) => {
          if (folderPath.length === path.length) return source;
          if (!indexed) return readDirectory(folderPath);
          const result = await readAndIndex(db, folderPath, source.rootId);
          if (result.indexed) editable.add(folderPath.join('/'));
          return result.listing;
        }, { rootId: source.rootId, path }, order, signal)) {
          entries = [...entries, ...batch.entries];
          partial ||= batch.partial;
          publish(false);
        }
      } catch (error) { reportException('index', 'expand', error);
        entries = [];
        editable.clear();
        partial = true;
      } finally {
        publish(true);
      }
    }
    void scan(listing);
    return () => { controller.abort(); };
  }, [db, expand, indexed, listing, order, path]);

  const files = useMemo(() => listing.status === 'complete'
    ? expand ? filterVisible(currentTree?.entries ?? [], query, filter)
      : listVisible<ScannedEntry | LibraryMatch>(globalMatches ?? listing.entries, query, order,
        moving ? 'folder' : filter).filter((item) => {
          if (!moving) return true;
          const parent = 'parentPath' in item ? item.parentPath : path;
          const address = [...parent, item.name].join('/');
          return !moving.some((source) => address === selectionPath(source) || address.startsWith(selectionPath(source) + '/'));
        })
    : [], [listing, query, order, filter, globalMatches, moving, expand, currentTree, path]);

  function searchRoot() {
    if (inFlight.current || (!moving && selected) || listing.status !== 'complete' || !query.trim()) return;
    inFlight.current = true;
    const controller = new AbortController();
    search.current = controller;
    setSearching(true);
    setNotice('');
    setGlobalMatches(null);
    void searchLibrary((folder) => readPublicDirectory(db, folder), listing.rootId, query, controller.signal)
      .then(({ matches, partial }) => {
        if (!controller.signal.aborted) {
          setGlobalMatches(matches);
          if (partial) setNotice(text.searchPartial);
        }
      })
      .catch((error) => { reportException('index', 'search', error); setNotice(text.folderUnavailable); })
      .finally(() => {
        search.current = null;
        inFlight.current = false;
        setSearching(false);
      });
  }

  function chooseSort() {
    const fields: { field: SortField; title: string }[] = [
      { field: 'name', title: text.sortName }, { field: 'addedAt', title: text.sortAdded },
      { field: 'modifiedAt', title: text.sortModified },
      { field: 'sizeBytes', title: text.sortSize },
    ];
    const choices = fields.flatMap(({ field, title }) => [false, true].map((descending) => ({
      field, descending, title: title + ' · ' + (descending ? text.descending : text.ascending),
    })));
    const toggle = choices.length;
    const marker = order.foldersFirst ? '✓ ' : '';
    ActionSheetIOS.showActionSheetWithOptions({
      title: text.sort,
      options: [...choices.map(({ title }) => title), marker + text.foldersFirst, text.cancel],
      cancelButtonIndex: toggle + 1,
    }, (index) => {
      if (index === toggle) setOrder((current) => ({ ...current, foldersFirst: !current.foldersFirst }));
      const choice = choices[index];
      if (choice) setOrder((current) => ({ ...current, field: choice.field, descending: choice.descending }));
    });
  }

  function chooseFilter() {
    const options: (FileKind | 'all')[] = moving ? ['all', 'folder'] : ['all', 'folder', 'photo', 'video', 'archive', 'other'];
    ActionSheetIOS.showActionSheetWithOptions({
      title: text.filter, options: [...options.map((kind) => text[kind]), text.cancel],
      cancelButtonIndex: options.length,
    }, (index) => { if (options[index]) setFilter(options[index]); });
  }

  function selection(item: ScannedEntry | LibraryMatch): ZipSelection | null {
    if (listing.status !== 'complete' || !indexed || globalMatches || expanding || !item.stableIdentity) return null;
    const parent = 'parentPath' in item ? item.parentPath : path;
    if (expand && !currentTree?.editable.has(parent.join('/'))) return null;
    return { rootId: listing.rootId, path: parent, name: item.name, expectedIdentity: item.stableIdentity, kind: item.kind };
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
          if (!await retireArchives(db, eligible.rootId, eligible.sources)) return 'pending';
          setArchiveDisposition(undefined);
          setNotice(text.archiveTrashed);
          return 'handled';
        });
      } },
    ]);
  }

  function requestTrash(entries: readonly ZipSelection[]) {
    if (!entries.length || inFlight.current) return;
    Alert.alert(text.moveToTrash, text.moveToTrashExplanation, [
      { text: text.cancel, style: 'cancel' },
      { text: text.moveToTrash, style: 'destructive', onPress: () => runOperation(() => trashSelected(db, entries)) },
    ]);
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
      router.setParams({ restoreTrash: undefined });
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

  function runOperation(perform: () => Promise<'committed' | 'blocked' | 'pending' | 'handled'>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setNotice('');
    void (async () => {
      try {
        const result = await perform();
        if (result === 'blocked') setNotice(text.renameBlocked);
        if (result === 'pending') {
          setNotice(text.renamePending);
          setMoving(null);
          setIndexed(false);
        }
        if (result === 'committed') {
          setMoving(null);
          setSelected(null);
          const refreshed = await readAndIndex(db, path);
          setListing(refreshed.listing);
          setIndexed(refreshed.indexed);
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

  function renderEntry({ item }: { item: ScannedEntry | LibraryMatch }) {
    const folder = item.kind === 'folder';
    const parent = 'parentPath' in item ? item.parentPath : path;
    const address = [...parent, item.name].join('/');
    const prefix = 'parentPath' in item ? (expand ? parent.slice(path.length) : parent) : [];
    const mediaKind = item.kind === 'photo' || item.kind === 'video' ? item.kind : null;
    const canEdit = selection(item) !== null;
    const label = (
      <Text numberOfLines={1} testID={mediaKind ? undefined : `library.item.${item.name}`}
        style={{ color: colors.text, paddingRight: currentColumns !== 1 && !selected && !moving && canEdit ? 26 : 0 }}>
        {prefix.length > 0 && <Text style={{ color: dark ? '#A3A3A3' : '#737373' }}>{prefix.join('/') + '/'}</Text>}
        {item.name}
      </Text>
    );
    const row = [styles.row, { borderBottomColor: colors.border }];
    const marked = selected?.some((entry) => selectionPath(entry) === [...parent, item.name].join('/'));
    const canFavorite = item.kind === 'folder' || item.kind === 'photo' || item.kind === 'video';
    const canExtract = item.kind === 'archive' && /\.(zip|rar|[r-z]\d{2})$/i.test(item.name);
    const beginMove = () => {
      setFilter('all');
      const source = selection(item);
      if (source) setMoving([source]);
    };
    const favorite = () => {
      const target = selection(item);
      if (!target) return;
      void favoriteIndexedEntry(db, target.rootId, selectionPath(target), target.expectedIdentity, Date.now())
        .then((saved) => setNotice(saved ? text.favoriteAdded : text.renameBlocked))
        .catch((error) => { reportException('index', 'favorite', error); return setNotice(text.saveError); });
    };
    const setCover = (frameMs: number | null) => {
      const target = selection(item);
      if (!target) return;
      void (async () => {
        const jpeg = await getCoverImage(target.rootId, address, target.expectedIdentity, mediaKind === 'video', frameMs ?? 0);
        const saved = jpeg && await saveAlbumCover(db, target.rootId, address, target.expectedIdentity, jpeg, frameMs);
        if (saved) setCoverRevision((revision) => revision + 1);
        setNotice(saved ? text.coverSaved : text.mediaUnavailable);
      })().catch((error) => { reportException('index', 'saveCover', error); return setNotice(text.saveError); });
    };
    const editCover = () => {
      if (mediaKind !== 'video') { setCover(null); return; }
      Alert.prompt(text.coverTime, undefined, [
        { text: text.cancel, style: 'cancel' },
        { text: text.setCover, onPress: (value) => {
          const seconds = value?.trim().replace(',', '.');
          if (!seconds || !/^\d+(\.\d{1,3})?$/.test(seconds) || Number(seconds) > 315_360_000) {
            setNotice(text.coverTimeError);
            return;
          }
          setCover(Math.round(Number(seconds) * 1000));
        } },
      ], 'plain-text', '0', 'decimal-pad');
    };
    const options = () => {
      const actions = [
        { title: text.rename, run: () => requestRename(item) },
        { title: text.move, run: beginMove },
        { title: text.moveToTrash, run: () => {
          const target = selection(item);
          if (target) requestTrash([target]);
        } },
        ...(canExtract ? [{ title: text.extract, run: () => requestExtract(item) }] : []),
        ...(canFavorite ? [{ title: text.compress, run: () => {
          const target = selection(item);
          if (target) requestZip([target]);
        } }] : []),
        ...(canFavorite ? [{ title: text.addFavorite, run: favorite }] : []),
        ...(mediaKind && parent.length ? [{ title: text.setCover, run: editCover }] : []),
        ...(folder ? [{ title: text.resetCover, run: () => {
          const target = selection(item);
          if (target) void resetAlbumCover(db, target.rootId, address, target.expectedIdentity)
            .then(() => setCoverRevision((revision) => revision + 1)).catch((error) => { reportException('index', 'resetCover', error); return setNotice(text.saveError); });
        } }] : []),
      ];
      ActionSheetIOS.showActionSheetWithOptions({
        options: [...actions.map(({ title }) => title), text.cancel],
        cancelButtonIndex: actions.length,
      }, (choice) => actions[choice]?.run());
    };
    const preview = listing.status === 'complete' && !moving ? (
      <LibraryPreview key={JSON.stringify([listing.rootId, address, item.stableIdentity, item.sizeBytes, item.modifiedAt, folder ? coverRevision : 0])}
        rootId={listing.rootId} address={address} item={item}
        ratio={aspectRatios[currentColumns]} photoLabel={text.photo} videoLabel={text.video} />
    ) : null;
    const content = currentColumns === 1
      ? <View style={[styles.fileRow, styles.caption]}>{preview}{label}</View>
      : <>{preview}{label}</>;
    const entry = selected && !moving ? (
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!marked, disabled: !canEdit }}
        accessibilityLabel={item.name} disabled={!canEdit} onPress={() => toggleSelection(item)} style={styles.fileName}>
        {content}
      </Pressable>
    ) : mediaKind && !moving ? (
      <Pressable testID={`library.media.${item.name}`} accessibilityRole="button" disabled={loading}
        style={styles.fileName} onPress={() => {
        if (listing.status !== 'complete' || inFlight.current) return;
        const rootId = listing.rootId;
        inFlight.current = true;
        setLoading(true);
        setNotice('');
        const playlist = files.flatMap((entry): LibraryMedia[] => {
          if (entry.kind !== 'photo' && entry.kind !== 'video') return [];
          const parent = 'parentPath' in entry ? entry.parentPath : path;
          return [{ path: [...parent, entry.name].join('/'), identity: entry.stableIdentity, kind: entry.kind }];
        });
        void openLibraryMedia(db, {
          rootId, path: address, identity: item.stableIdentity,
          kind: mediaKind, dismissTitle: text.closeViewer, speedTitle: text.speed,
          favoriteTitle: text.addFavorite, coverTitle: text.setCover, cancelTitle: text.cancel,
          onCoverSaved: () => {
            setCoverRevision((revision) => revision + 1);
            setNotice(text.coverSaved);
          },
        }, playlist).then((opened) => {
          if (!opened) setNotice(text.mediaUnavailable);
        }).catch((error) => { reportException('index', 'playback', error); return setNotice(text.mediaUnavailable); }).finally(() => {
          inFlight.current = false;
          setLoading(false);
        });
      }}>{content}</Pressable>
    ) : folder || 'parentPath' in item ? (
      <Pressable accessibilityRole="button" testID={`library.folder.${item.name}`} disabled={loading} style={styles.fileName}
        onPress={() => { void load(folder ? [...parent, item.name] : parent); }}>
        {content}
      </Pressable>
    ) : <View style={styles.fileName}>{content}</View>;
    return (
      <View style={currentColumns === 1 ? [row, styles.fileRow] : {
        width: (width - 32) / currentColumns, padding: 4, position: 'relative',
      }}>
        {entry}
        {canEdit && selected && !moving && currentColumns === 1 && (
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!marked }}
            onPress={() => toggleSelection(item)} style={styles.selectBox}>
            <Text style={{ color: colors.text }}>{marked ? '✓' : text.selectItem}</Text>
          </Pressable>
        )}
        {canEdit && selected && !moving && currentColumns !== 1 && <View pointerEvents="none" style={styles.mark}>
          <SymbolView name={marked ? 'checkmark.circle.fill' : 'circle'} size={24} tintColor={marked ? colors.primary : '#FFFFFF'} />
        </View>}
        {canEdit && !selected && !moving && (currentColumns === 1 ? (
          <>
            <Button title={text.rename} testID={`library.rename.${item.name}`} disabled={loading} onPress={() => requestRename(item)} />
            <Button title={text.move} testID={`library.move.${item.name}`} disabled={loading} onPress={beginMove} />
            <Button title="…" accessibilityLabel={text.itemActions}
              testID={`library.actions.${item.name}`} disabled={loading} onPress={options} />
          </>
        ) : <Pressable accessibilityRole="button" accessibilityLabel={text.itemActions}
          testID={`library.actions.${item.name}`} disabled={loading} onPress={options} hitSlop={6}
          style={[styles.cardAction, { backgroundColor: colors.background }]}>
          <SymbolView name="ellipsis" size={16} tintColor={colors.text} />
        </Pressable>)}
      </View>
    );
  }

  function addMenu() {
    const actions = [
      { title: text.chooseFolder, run: () => { void load([], true); } },
      ...(indexed && !moving && !selected && !globalMatches && !expanding ? [
        { title: text.createFolder, run: requestFolder },
        { title: text.importFiles, run: () => { void importFiles(pickImportFiles, false, true); } },
        { title: text.importPhotos, run: () => { void importFiles(pickImportPhotos); } },
      ] : []),
    ];
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...actions.map(({ title }) => title), text.cancel], cancelButtonIndex: actions.length,
    }, (choice) => actions[choice]?.run());
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Text accessibilityRole="header" testID="screen.library" style={[ui.title, styles.brand, { color: colors.text }]}>
          {moving ? text.move : 'tidyin'}
        </Text>
        {(!selected || !!moving) && <>
          <IconButton symbol="magnifyingglass" label={text.search} selected={searchOpen} onPress={() => {
            if (searchOpen) { search.current?.abort(); setQuery(''); setGlobalMatches(null); }
            setSearchOpen(!searchOpen);
          }} />
          {!moving && <IconButton symbol="plus" label={text.add} onPress={addMenu} disabled={loading} />}
          {moving && <Button title={text.cancel} onPress={() => setMoving(null)} />}
        </>}
      </View>
      {!moving && listing.status !== 'complete' && <Button title={text.chooseFolder} disabled={loading} onPress={() => { void load([], true); }} />}
      {path.length > 0 && (
        <Button title={text.parentFolder} disabled={loading} onPress={() => { void load(path.slice(0, -1)); }} />
      )}
      {selectionFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderAccess}</Text>}
      {!!notice && <Text accessibilityRole="alert" testID="library.notice" style={{ color: colors.text }}>{notice}</Text>}
      {missingNames.length > 0 && <View>
        <ScrollView style={styles.missingNames}>
          <Text selectable style={{ color: colors.text }}>{missingNames.join('\n')}</Text>
        </ScrollView>
        {moreMissing && <Button title={text.more} onPress={loadMoreMissing} />}
      </View>}
      {importProgress && <View>
        <Text style={{ color: colors.text }}>{text.importProgress(importProgress.file, importProgress.count, importProgress.percent)}</Text>
        <Button title={text.cancel} onPress={() => { importJob.current?.abort(); cancelImport(); }} />
      </View>}
      {zipProgress && <View>
        <Text style={{ color: colors.text }}>
          {(zipProgress.mode === 'compress' ? text.compressProgress : text.extractProgress)(zipProgress.percent)}
        </Text>
        <Button title={text.cancel} onPress={() => { archiveJob.current?.abort(); cancelArchive(); }} />
      </View>}
      {archiveDisposition && !loading && <Button title={text.archiveToTrash} onPress={requestArchiveTrash} />}
      {!notice && recoveryPending && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.renamePending}</Text>}
      {loading ? <ActivityIndicator /> : listing.status === 'complete' ? (
        <>
          {moving ? <Text style={[styles.breadcrumb, { backgroundColor: colors.card, color: colors.text }]}>
            {[listing.label, ...path].join(' / ')}
          </Text> : <Pressable accessibilityRole="button" accessibilityLabel={text.chooseFolder} disabled={loading}
            onPress={() => { void load([], true); }} style={[styles.breadcrumb, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <SymbolView name="folder" size={20} tintColor={colors.text} />
            <Text numberOfLines={2} style={[styles.breadcrumbText, { color: colors.text }]}>{[listing.label, ...path].join(' / ')}</Text>
            <SymbolView name="chevron.right" size={13} tintColor={colors.text} />
          </Pressable>}
          {restoringTrash.length > 0 && <View style={styles.fileRow}>
            <Button title={text.restoreHere} disabled={!indexed || !!globalMatches || !!moving} onPress={restoreHere} />
            <Button title={text.cancel} onPress={() => router.setParams({ restoreTrash: undefined })} />
          </View>}
          <Text style={[ui.muted, { color: colors.text }]}>
            {text.itemCount(files.length)}
            {listing.availableBytes !== undefined && ` · ${text.availableSpace} ${new Intl.NumberFormat(language, {
              maximumFractionDigits: 1,
            }).format(listing.availableBytes / 1e9)} GB`}
          </Text>
          <View style={[styles.fileRow, styles.toolbar]}>
            {indexed && !globalMatches && !moving && <Button title={selected ? text.cancel : text.select}
              onPress={() => setSelected(selected ? null : [])} />}
            {path.length > 0 && !moving && !globalMatches && (
              <Pressable accessibilityRole="switch" accessibilityLabel={descendantAccessibilityLabel(language) ?? text.showDescendants}
                accessibilityState={{ checked: showDescendants }}
                testID="library.descendants-toggle" style={styles.selectBox}
                onPress={() => {
                  setExpanded(null);
                  setShowDescendants(!showDescendants);
                }}>
                <SymbolView name={showDescendants ? 'book' : 'book.closed'} size={24}
                  tintColor={showDescendants ? colors.primary : colors.text} />
              </Pressable>
            )}
            <IconButton symbol="arrow.up.arrow.down" label={text.sort} onPress={chooseSort} />
            <IconButton symbol="line.3.horizontal.decrease" label={text.filter} onPress={chooseFilter} />
            <IconButton symbol="square.grid.2x2" label={text.layout} testID="library.layout" onPress={chooseLayout} />
            <IconButton symbol="arrow.clockwise" label={text.refreshFolder} testID="library.refresh" onPress={() => { void load(path); }} />
          </View>
          {retryImport.length > 0 && <Button title={text.retryImport} onPress={() => { void importFiles(async () => retryImport, true); }} />}
          {keepSource.length > 0 && <Button title={text.removeOriginal} onPress={requestSourceDeletion} />}
          {moving && indexed && <Button title={text.createFolder} onPress={requestFolder} />}
          {searchOpen && <TextInput
            value={query}
            onChangeText={(value) => {
              setQuery(value);
              setGlobalMatches(null);
              setNotice('');
            }}
            editable={!searching}
            placeholder={text.findInFolder}
            placeholderTextColor={colors.text}
            accessibilityLabel={text.findInFolder}
            style={[styles.search, { color: colors.text, borderColor: colors.border }]}
          />}
          {searchOpen && (moving || !selected) && (
            searching ? <Button title={text.cancel} onPress={() => search.current?.abort()} />
              : <Button title={text.searchAll} disabled={!query.trim()} onPress={searchRoot} />
          )}
          {(searching || expanding) && <ActivityIndicator />}
          {currentTree?.partial && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.searchPartial}</Text>}
          <FlatList key={currentColumns} testID={`library.layout.${currentColumns}`} numColumns={currentColumns} data={files}
            keyExtractor={(item) => 'parentPath' in item ? [...item.parentPath, item.name].join('/') : item.name}
            renderItem={renderEntry}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={expanding ? undefined : <Text style={{ color: colors.text }}>{text.emptyFolder}</Text>} />
          {selected && !moving && <View style={[styles.selectionBar, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={{ color: colors.text }}>{text.itemCount(selected.length)}</Text>
            <Button title={text.move} disabled={!selected.length} onPress={() => { setFilter('all'); setMoving(selected); }} />
            <Button title={text.compress} testID="library.compress" disabled={!selected.length} onPress={() => requestZip()} />
            <Button title={text.moveToTrash} disabled={!selected.length} onPress={() => requestTrash(selected)} />
          </View>}
          {moving && <Button title={text.moveHere} testID="library.move-here"
            disabled={loading || !!globalMatches || !indexed || listing.rootId !== moving[0]?.rootId || !buildMoveTargets(moving, path)}
            onPress={() => runChange(moving)} />}
        </>
      ) : (
        <Text style={{ color: colors.text }}>
          {listing.status === 'unselected' ? text.chooseFolderHint
            : listing.status === 'needs_access' ? text.folderAccess : text.folderUnavailable}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, gap: 10, paddingHorizontal: 16, paddingTop: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brand: { flex: 1 },
  breadcrumb: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 48,
    borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  breadcrumbText: { flex: 1, fontSize: 15, fontWeight: '600' },
  selectionBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', borderRadius: 14, padding: 8,
    borderWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 24, fontWeight: '600' },
  search: { borderWidth: 1, borderRadius: 8, minHeight: 44, paddingHorizontal: 12 },
  row: { minHeight: 48, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  fileRow: { flexDirection: 'row', alignItems: 'center' },
  toolbar: { flexWrap: 'wrap' },
  missingNames: { maxHeight: 136 },
  fileName: { flex: 1 },
  caption: { minWidth: 0, gap: 6 },
  cardAction: { position: 'absolute', right: 4, bottom: 3, width: 28, height: 28, borderRadius: 8,
    justifyContent: 'center', alignItems: 'center' },
  mark: { position: 'absolute', top: 8, right: 8 },
  selectBox: { minHeight: 44, minWidth: 56, justifyContent: 'center', alignItems: 'center' },
});
