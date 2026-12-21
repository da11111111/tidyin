import { useLibraryResults } from '../src/useLibraryResults';
import { useLibraryFileActions } from '../src/useLibraryFileActions';
import { performanceNow, reportException, reportPerformance } from '../src/diagnostics.ts';
import { beginFolderSelectionMeasurement, cancelFolderSelectionMeasurement, finishFolderSelectionMeasurement } from '../src/folderSelectionPerformance';
import { takePartialSelection } from '../src/selectionListing';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { FlatList as GestureFlatList, GestureDetector } from 'react-native-gesture-handler';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { ActionSheetIOS, ActivityIndicator, Button, FlatList, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View, type HostInstance } from 'react-native';

import { LibraryEntry } from '../src/LibraryEntry';
import { useLibraryContextOverlay } from '../src/LibraryContextOverlay';
import { lockedScrollCorrection, updateContextMenuOwners } from '../src/contextMenuScrollLock';
import { LibraryCell, LibraryCellLayer } from '../src/LibraryCell';
import { useReduceMotion } from '../src/useReduceMotion';
import { LibrarySortPopover } from '../src/LibrarySortPopover';
import { gridColumns, LibraryGridPopover, type GridColumns } from '../src/LibraryGridPopover';
import type { PopoverAnchor } from '../src/AnchoredPopover';
import { libraryStyles as styles } from '../src/libraryStyles';
import { rememberDirectory, restoreDirectory } from '../src/directoryRestore';
import { readAndIndex } from '../src/libraryRefresh';
import { readSetting, saveSetting } from '../src/database';
import { useLabels } from '../src/labels';
import { IconButton, ui } from '../src/ui';
import { DeleteConfirmationModal } from '../src/DeleteConfirmationModal';
import { useLanguage } from '../src/language';
import { buildMoveTargets, type MoveSelection } from '../src/moveSelection';
import {
  cancelArchive, cancelImport, descendantAccessibilityLabel, pickImportFiles, pickImportPhotos,
  releaseImportSources, selectRoot,
  type DirectoryListing,
} from '../src/rootFiles';
import type { ScannedEntry } from '../src/scanPlan';
import type { ZipSelection } from '../src/zipSelection';
import type { LibraryMatch } from '../src/searchLibrary';
import { isReservedTrashPath } from '../src/trashPaths';
import { currentDirectoryName, directorySwipeTarget, recordDirectoryVisit, sameDirectory, type DirectoryHistory } from '../src/directoryNavigation';
import { useDirectorySwipes } from '../src/useDirectorySwipes';
import { openLibraryMedia, type LibraryMediaSession } from '../src/openLibraryMedia';
import { activeRootId, observeFile, watchDirectoryProgress } from '../src/rootFiles';
import { invalidateDirectorySnapshots } from '../src/directorySnapshot';
import { FolderOptimizationModal, type OptimizationProgress } from '../src/FolderOptimizationModal';
import { previewCacheEpoch } from '../src/previewCache';
import { reconcileCoverVisit, subscribeCoverReplacements } from '../src/coverNavigation';
import { optimizeSelectedDirectory } from '../src/optimizeSelectedDirectory';
import { partialEntryKey } from '../src/partialDirectoryAccess';

function partialAccessFor(result: { listing: DirectoryListing; partialOperable?: ReadonlySet<string> }) {
  return result.listing.status === 'complete' && result.listing.partial && result.partialOperable
    ? { listing: result.listing, keys: result.partialOperable } : null;
}

export default function Library() {
  const focused = useIsFocused();
  const { cancel: cancelContextOverlay } = useLibraryContextOverlay();
  useFocusEffect(useCallback(() => () => cancelContextOverlay(), [cancelContextOverlay]));
  const db = useSQLiteContext();
  const router = useRouter();
  const params = useLocalSearchParams<{ restoreTrash?: string; rootChanged?: string; optimizationIncomplete?: string; openFolder?: string }>();
  const restoringTrash = typeof params.restoreTrash === 'string' && /^[a-f0-9,]+$/.test(params.restoreTrash)
    ? params.restoreTrash.split(',') : [];
  const text = useLabels();
  const { language } = useLanguage();
  const { colors, dark } = useTheme();
  const { width, height: windowHeight } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const [columns, setColumns] = useState<GridColumns>(3);
  const [sortAnchor, setSortAnchor] = useState<PopoverAnchor | null>(null);
  const [gridAnchor, setGridAnchor] = useState<PopoverAnchor | null>(null);
  const sortButton = useRef<HostInstance>(null);
  const gridButton = useRef<HostInstance>(null);
  const savingGrid = useRef(false);
  const [path, setPath] = useState<readonly string[]>([]);
  const displayMeasurement = useRef<{ stage: string; started: number; path: string; columns?: GridColumns; ready: boolean } | null>(null);
  const [measurementVersion, setMeasurementVersion] = useState(0);
  const beginDisplayMeasurement = useCallback((stage: string, target: readonly string[], columns?: GridColumns) => {
    displayMeasurement.current = { stage, started: performanceNow(), path: JSON.stringify(target), columns, ready: false };
    setMeasurementVersion((version) => version + 1);
  }, []);
  const thumbnailDisplayed = useCallback(() => {
    const measurement = displayMeasurement.current;
    if (!measurement?.ready) return;
    reportPerformance(measurement.stage + 'Thumbnail', performanceNow() - measurement.started);
    displayMeasurement.current = null;
  }, []);
  const focusPath = useRef<readonly string[]>([]);
  const forward = useRef<DirectoryHistory>([]);
  const lastMedia = useRef<LibraryMediaSession | null>(null);
  const listRef = useRef<FlatList<ScannedEntry | LibraryMatch>>(null);
  const listViewportRef = useRef<HostInstance>(null);
  const listGeometryRevision = useRef(0);
  const listLayout = useRef('');
  const listScrollY = useRef<number | null>(null);
  const [menuOwners, setMenuOwners] = useState<ReadonlySet<symbol>>(() => new Set());
  const menuOwnersRef = useRef(menuOwners);
  const lockedScrollY = useRef<number | null>(null);
  const setContextMenuOpen = useCallback((owner: symbol, open: boolean) => {
    const current = menuOwnersRef.current;
    const next = updateContextMenuOwners(current, owner, open);
    if (next === current) return;
    menuOwnersRef.current = next;
    if (current.size === 0 && next.size > 0) {
      lockedScrollY.current = listScrollY.current ?? 0;
      listRef.current?.scrollToOffset({ offset: lockedScrollY.current, animated: false });
    } else if (next.size === 0) lockedScrollY.current = null;
    setMenuOwners(next);
  }, []);
  const contextMenuOpen = menuOwners.size > 0;
  useLayoutEffect(() => {
    // Stop any remaining native deceleration after scrolling is disabled.
    if (contextMenuOpen && lockedScrollY.current !== null) {
      listRef.current?.scrollToOffset({ offset: lockedScrollY.current, animated: false });
    }
  }, [contextMenuOpen]);
  const [previewIndex, setActivePreviewIndex] = useState<number | null>(null);
  const [visibleIndices, setVisibleIndices] = useState<ReadonlySet<number>>(() => new Set());
  const [viewabilityConfig] = useState(() => ({ itemVisiblePercentThreshold: 1 }));
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
    const next = new Set(viewableItems.flatMap(({ index }) => index == null ? [] : [index]));
    setVisibleIndices((previous) => previous.size === next.size && [...next].every((index) => previous.has(index))
      ? previous : next);
  }, []);
  const setPreviewLayer = useCallback((index: number, active: boolean) => {
    setActivePreviewIndex((current) => active ? index : current === index ? null : current);
  }, []);
  const scrollOffsets = useRef(new Map<string, number>());
  const visitedDirectories = useRef(new Map<string, {
    generation: number; result: Awaited<ReturnType<typeof readAndIndex>>;
  }>());
  const rememberVisit = useCallback((segments: readonly string[], result: Awaited<ReturnType<typeof readAndIndex>>) => {
    if (result.listing.status !== 'complete' || result.recoveryPending) return;
    const key = JSON.stringify(segments);
    const visits = visitedDirectories.current;
    visits.delete(key);
    visits.set(key, { generation: previewCacheEpoch(), result });
    if (visits.size > 128) visits.delete(visits.keys().next().value!);
  }, []);
  useEffect(() => subscribeCoverReplacements((root, replacements) => {
    for (const [key, visit] of visitedDirectories.current) {
      const next = reconcileCoverVisit(visit.result, root, JSON.parse(key) as string[], replacements);
      if (next) visit.result = next;
      else visitedDirectories.current.delete(key);
    }
  }), []);
  const pendingOffset = useRef<number | null>(null);
  const restorePending = useRef(true);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [listing, setListing] = useState<DirectoryListing>({ status: 'unselected' });
  const listingRef = useRef(listing);
  useLayoutEffect(() => { listingRef.current = listing; }, [listing]);
  const [loading, setLoading] = useState(true);
  useLayoutEffect(() => {
    const measurement = displayMeasurement.current;
    if (!measurement || measurement.ready || loading || measurement.path !== JSON.stringify(path)
        || (measurement.columns !== undefined && measurement.columns !== columns) || listing.status !== 'complete') return;
    measurement.ready = true;
    reportPerformance(measurement.stage + 'List', performanceNow() - measurement.started);
  }, [path, columns, loading, listing.status, measurementVersion]);
  const [optimization, setOptimization] = useState<OptimizationProgress | null>(null);
  const [optimizationCancellable, setOptimizationCancellable] = useState(false);
  const [cachedListing, setCachedListing] = useState(false);
  const requestSequence = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const [selectionFailed, setSelectionFailed] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const [partialAccess, setPartialAccess] = useState<ReturnType<typeof partialAccessFor>>(null);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const recoveryPendingRef = useRef(recoveryPending);
  useLayoutEffect(() => { recoveryPendingRef.current = recoveryPending; }, [recoveryPending]);
  const [notice, setNotice] = useState('');
  const [moving, setMoving] = useState<readonly MoveSelection[] | null>(null);
  const [selected, setSelected] = useState<readonly ZipSelection[] | null>(null);
  const inFlight = useRef(false);
  useFocusEffect(useCallback(() => () => {
    ++requestSequence.current;
    activeRequest.current?.abort();
    activeRequest.current = null;
    inFlight.current = false;
    setOptimization(null);
  }, []));
  const { query, setQuery, searchOpen, setSearchOpen, globalMatches, setGlobalMatches, searching, search,
    filter, setFilter, order, setOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files, searchRoot } = useLibraryResults({
      db, path, listing, indexed, moving, selected, inFlight, text, setNotice,
    });
  const currentColumns = moving ? 1 : columns;
  const { importFiles, requestSourceDeletion, requestZip, requestExtract, requestArchiveTrash, requestTrash,
    restoreHere, loadMoreMissing, runChange, toggleSelection, requestFolder, requestRename,
    trashConfirmationEntries, permanentDelete, deletePreferenceReady, deletePreferenceSaving,
    updatePermanentDelete, cancelTrashConfirmation, confirmTrashConfirmation,
    importJob, importProgress, zipProgress, archiveJob, missingNames, moreMissing, archiveDisposition,
    retryImport, setRetryImport, keepSource, setKeepSource } = useLibraryFileActions({
      db, text, path, listing, indexed, restoringTrash, clearRestoringTrash: () => router.setParams({ restoreTrash: undefined }),
      inFlight, selected, selection, setSelected, setMoving, setListing, setIndexed, setRecoveryPending, setLoading, setNotice,
      onRefreshed: (result) => setPartialAccess(partialAccessFor(result)),
    });

  useEffect(() => {
    let active = true;
    void readSetting(db, 'libraryColumns').then((value) => {
      const saved = gridColumns.find((choice) => choice === value);
      if (active && saved) setColumns(saved);
    }).catch((error) => { reportException('index', 'readLayout', error);});
    return () => { active = false; };
  }, [db]);

  function chooseGrid() {
    gridButton.current?.measureInWindow((x, y, width, height) => setGridAnchor({ x, y, width, height }));
  }

  function saveGrid(next: GridColumns) {
    if (savingGrid.current) return;
    if (next === columns) { setGridAnchor(null); return; }
    savingGrid.current = true;
    void saveSetting(db, 'libraryColumns', next).then(() => {
      beginDisplayMeasurement('grid', path, next);
      setColumns(next); setGridAnchor(null);
    })
      .catch((error) => { reportException('index', 'saveLayout', error); setNotice(text.saveError); })
      .finally(() => { savingGrid.current = false; });
  }

  const load = useCallback(async (segments: readonly string[], selecting = false, force = false,
    initialListing?: Extract<DirectoryListing, { status: 'complete' }>) => {
    if (inFlight.current) return;
    if (!selecting) beginDisplayMeasurement('navigation', segments);
    inFlight.current = true;
    const request = String(++requestSequence.current);
    const controller = new AbortController();
    activeRequest.current = controller;
    setOptimizationCancellable(!selecting);
    const isCurrent = () => String(requestSequence.current) === request;
    const previousPath = focusPath.current;
    let selectionWaiting = selecting;
    const subscription = selecting ? watchDirectoryProgress((event) => {
      if (!isCurrent()) return;
      if (event.stage === 'select' && selectionWaiting) { beginFolderSelectionMeasurement(); setOptimization({}); }
      if (event.stage === 'read' && event.request === request && event.total !== undefined && event.completed !== undefined) {
        setOptimization({ completed: event.completed, total: event.total });
      }
    }) : undefined;
    let selectionCommitted = false;
    try {
      const previousRoot = selecting ? await activeRootId() : null;
      if (selecting && !await selectRoot()) { cancelFolderSelectionMeasurement(); return; }
      selectionCommitted = selecting;
      selectionWaiting = false;
      let selectedRoot: string | null = null;
      if (selecting) {
        visitedDirectories.current.clear();
        selectedRoot = await activeRootId();
        if (!selectedRoot) throw new Error('Selected folder is unavailable');
        if (previousRoot && previousRoot !== selectedRoot) await invalidateDirectorySnapshots(db, previousRoot);
        if (!isCurrent()) return;
        setOptimizationCancellable(true);
      }
      if (!isCurrent()) return;
      restorePending.current = false;
      setRetryImport([]);
      setKeepSource([]);
      releaseImportSources();
      const directoryKey = JSON.stringify(segments);
      if (force) visitedDirectories.current.clear();
      const visited = visitedDirectories.current.get(directoryKey);
      const currentListing = listingRef.current;
      let cachedVisit = !selecting && !force && visited?.generation === previewCacheEpoch()
        && visited.result.listing.status === 'complete' && currentListing.status === 'complete'
        && visited.result.listing.rootId === currentListing.rootId ? visited.result : undefined;
      if (cachedVisit?.listing.status === 'complete' &&
          (await activeRootId() !== cachedVisit.listing.rootId || visited?.generation !== previewCacheEpoch())) {
        visitedDirectories.current.clear();
        cachedVisit = undefined;
      }
      if (!isCurrent()) return;
      if (!cachedVisit) setLoading(true);
      setSelectionFailed(false);
      setNotice('');
      if (selecting) setSelected(null);
      const selection = selecting && selectedRoot ? await optimizeSelectedDirectory(db, selectedRoot, {
        signal: controller.signal, progressId: request,
        onProgress: (completed) => { if (isCurrent()) setOptimization({ completed }); },
      }) : undefined;
      if (selection && !selection.complete && isCurrent()
          && !(selection.root.listing.status === 'complete' && selection.root.listing.partial)) setNotice(text.folderPartial);
      const next = selection?.root ?? cachedVisit ?? await readAndIndex(db, segments, undefined, {
        useCache: !force, progressId: selecting ? request : undefined, signal: controller.signal, initialListing,
        onListing: (initial) => {
          if (!isCurrent()) return;
          focusPath.current = segments;
          setPath(segments);
          setListing(initial);
          setIndexed(false);
          setPartialAccess(null);
          setCachedListing(false);
          if (!selecting) {
            setOptimization(null);
            setLoading(false);
          }
        },
      });
      if (selecting && next.listing.status !== 'complete') cancelFolderSelectionMeasurement();
      if (!isCurrent()) return;
      if (next.listing.status === 'complete') {
        rememberVisit(segments, next);
        forward.current = selecting ? [] : recordDirectoryVisit(previousPath, segments, forward.current);
        if (selecting) {
          lastMedia.current = null;
          scrollOffsets.current.clear();
        }
        pendingOffset.current = scrollOffsets.current.get(JSON.stringify(segments)) ?? 0;
      }
      focusPath.current = segments;
      setPath(segments);
      setQuery('');
      setGlobalMatches(null);
      setShowDescendants(false);
      setListing(next.listing);
      setIndexed(next.indexed);
      setPartialAccess(partialAccessFor(next));
      setCachedListing(next.cached);
      setRecoveryPending(next.recoveryPending);
      await rememberDirectory(db, next.listing, segments).catch((error) => {
        reportException('index', 'saveDirectory', error);
        setNotice(text.saveError);
      });
    } catch (error) { if (selecting) cancelFolderSelectionMeasurement(); reportException('index', 'refresh', error);
      if (!isCurrent()) return;
      if (selecting && !selectionCommitted) setSelectionFailed(true);
      else {
        focusPath.current = segments;
        setPath(segments);
        setIndexed(false);
        setListing({ status: 'incomplete' });
      }
    } finally {
      subscription?.remove();
      if (isCurrent()) {
        activeRequest.current = null;
        setOptimization(null);
        inFlight.current = false;
        setLoading(false);
      }
    }
  }, [beginDisplayMeasurement, db, rememberVisit, setKeepSource, setRetryImport, setGlobalMatches, setQuery, setShowDescendants, text.folderPartial, text.saveError]);

  const cancelOptimization = useCallback(() => {
    cancelFolderSelectionMeasurement();
    ++requestSequence.current;
    activeRequest.current?.abort();
    activeRequest.current = null;
    inFlight.current = false;
    setOptimization(null);
    setLoading(false);
    setIndexed(false);
    setCachedListing(false);
    setListing({ status: 'incomplete' });
    setNotice(text.folderUnavailable);
  }, [text.folderUnavailable]);

  useEffect(() => {
    if (!focused || params.rootChanged === '1' || inFlight.current || loading || optimization || listing.status !== 'complete') return;
    const frame = requestAnimationFrame(() => finishFolderSelectionMeasurement(listing.entries.length, cachedListing));
    return () => cancelAnimationFrame(frame);
  }, [focused, params.rootChanged, loading, optimization, listing, cachedListing]);

  useEffect(() => {
    if (loading || pendingOffset.current === null) return;
    const offset = pendingOffset.current;
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({ offset, animated: false });
      pendingOffset.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, path]);

  const rememberMedia = useCallback((session: LibraryMediaSession) => { lastMedia.current = session; }, []);

  const openLastMedia = useCallback(() => {
    const session = lastMedia.current;
    if (!session || inFlight.current) return;
    inFlight.current = true;
    setNotice('');
    void (async () => {
      const { rootId, path: mediaPath, identity } = session.source;
      if (!identity || await activeRootId() !== rootId) return false;
      const file = await observeFile(rootId, mediaPath);
      if (file.state !== 'present' || file.fingerprint !== identity) return false;
      return openLibraryMedia(db, { ...session.source, onViewed: (current) => {
        lastMedia.current = { ...session, source: { ...session.source, ...current } };
      } }, session.entries);
    })().then((opened) => {
      if (opened) beginDisplayMeasurement('mediaReturn', focusPath.current);
      if (!opened) { lastMedia.current = null; setNotice(text.mediaUnavailable); }
    }).catch((error) => {
      reportException('index', 'reopenMedia', error);
      setNotice(text.mediaUnavailable);
    }).finally(() => { inFlight.current = false; });
  }, [beginDisplayMeasurement, db, text.mediaUnavailable]);

  const handleDirectorySwipe = useCallback((direction: 'left' | 'right') => {
    if (inFlight.current || lockedScrollY.current !== null) return;
    const target = directorySwipeTarget(focusPath.current, direction, forward.current, !!lastMedia.current);
    if (target?.type === 'directory' && !sameDirectory(target.path, focusPath.current)) void load(target.path);
    else if (target?.type === 'lastMedia') openLastMedia();
  }, [load, openLastMedia]);
  const directorySwipes = useDirectorySwipes(
    !contextMenuOpen && !loading && listing.status === 'complete' && !moving && !selected && !searchOpen && !searching
      && !globalMatches && !expanding && !sortAnchor && !gridAnchor && !restoringTrash.length,
    handleDirectorySwipe,
  );

  useEffect(() => {
    if (params.rootChanged !== '1' || inFlight.current) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      router.setParams({ rootChanged: undefined, optimizationIncomplete: undefined });
      visitedDirectories.current.clear();
      forward.current = [];
      lastMedia.current = null;
      scrollOffsets.current.clear();
      void load([], false, false, takePartialSelection()).then(() => {
        if (params.optimizationIncomplete === '1') setNotice(text.folderPartial);
      });
    });
    return () => { active = false; };
  }, [params.rootChanged, params.optimizationIncomplete, load, router, loading, searching, text.folderPartial]);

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
    if (inFlight.current || params.rootChanged === '1' || typeof params.openFolder === 'string') return;
    let active = true;
    const controller = new AbortController();
    const opened = focusPath.current;
    const restoring = restorePending.current;
    const current = () => active && !inFlight.current && focusPath.current === opened
      && restorePending.current === restoring;
    const refresh = async () => {
      const visible = listingRef.current;
      if (!restoring && visible.status === 'complete' && !recoveryPendingRef.current
          && await activeRootId() === visible.rootId) return;
      if (restoring) {
        setLoading(true);
        if (restoreAttempt > 0) setSelectionFailed(false);
      }
      const { path: target, next } = restoring
        ? await restoreDirectory(db, await activeRootId(), (segments, root) => readAndIndex(db, segments, root, { useCache: true, signal: controller.signal }))
        : { path: opened, next: await readAndIndex(db, opened, undefined, { useCache: true, indexOnly: true, signal: controller.signal }) };
      if (!current()) return;
      rememberVisit(target, next);
      if (restoring) {
        restorePending.current = next.listing.status !== 'complete';
        focusPath.current = target;
        setPath(target);
        setLoading(false);
      }
      setListing(next.listing);
      setIndexed(next.indexed);
      setPartialAccess(partialAccessFor(next));
      setCachedListing(next.cached);
      setRecoveryPending(next.recoveryPending);
    };
    void refresh().catch((error) => {
      if (!controller.signal.aborted) reportException('index', restoring ? 'restoreDirectory' : 'focusRefresh', error);
      if (!current()) return;
      setIndexed(false);
      setListing({ status: 'incomplete' });
      setLoading(false);
    });
    return () => { active = false; controller.abort(); };
  }, [db, params.rootChanged, params.openFolder, rememberVisit, restoreAttempt]));

  function chooseSort() {
    sortButton.current?.measureInWindow((x, y, width, height) => setSortAnchor({ x, y, width, height }));
  }

  function selection(item: ScannedEntry | LibraryMatch): ZipSelection | null {
    if (listing.status !== 'complete' || globalMatches || expanding || !item.stableIdentity) return null;
    if (!indexed && !(listing.partial && partialAccess?.listing === listing && partialAccess.keys.has(partialEntryKey(item)))) return null;
    const parent = 'parentPath' in item ? item.parentPath : path;
    if (isReservedTrashPath([...parent, item.name])) return null;
    if (expand && !currentTree?.editable.has(parent.join('/'))) return null;
    return { rootId: listing.rootId, path: parent, name: item.name, expectedIdentity: item.stableIdentity, kind: item.kind };
  }

  function addMenu() {
    const actions = [
      { title: text.chooseFolder, run: () => { void load([], true); } },
      ...(indexed && !moving && !globalMatches && !expanding ? [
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
    <>
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <FolderOptimizationModal progress={optimization} title={text.optimizingFolder} checking={text.checkingFolder}
        cancelLabel={text.cancel} onCancel={optimizationCancellable ? cancelOptimization : undefined} />
      <View style={styles.header}>
        <Text accessibilityRole="header" testID="screen.library" style={[ui.heading, moving ? styles.movingTitle : styles.brand, { color: colors.text }]}>
          {moving ? text.move : 'tidyin'}
        </Text>
        <IconButton symbol="magnifyingglass" label={text.search} selected={searchOpen} onPress={() => {
          if (searchOpen) { search.current?.abort(); setQuery(''); setGlobalMatches(null); }
          setSearchOpen(!searchOpen);
        }} />
        {!moving && <IconButton symbol="plus" label={text.add} onPress={addMenu} disabled={loading} />}
        {moving && <Button title={text.cancel} onPress={() => setMoving(null)} />}
      </View>
      {!moving && listing.status !== 'complete' && <Button title={text.chooseFolder} disabled={loading} onPress={() => { void load([], true); }} />}
      {!loading && listing.status !== 'complete' && listing.status !== 'unselected' &&
        <Button title={text.retry} testID="library.retry" onPress={() => {
          if (restorePending.current) setRestoreAttempt((n) => n + 1);
          else void load(path, false, true);
        }} />}
      {!loading && listing.status !== 'complete' && path.length > 0 && <Pressable accessibilityRole="button"
        accessibilityLabel={text.parentFolder} testID="library.back" onPress={() => { void load(path.slice(0, -1)); }}
        style={styles.folderBack}>
        <SymbolView name="chevron.left" size={19} tintColor={colors.primary} />
      </Pressable>}
      {selectionFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderAccess}</Text>}
      {!!notice && <Text accessibilityRole="alert" testID="library.notice" style={{ color: colors.text }}>{notice}</Text>}
      {cachedListing && !loading && listing.status === 'complete' && !listing.partial && <Pressable accessibilityRole="button" onPress={() => { void load(path, false, true); }}>
        <Text style={{ color: colors.text }}>{text.cachedFolder} · {text.retry}</Text>
      </Pressable>}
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
          <View style={[styles.breadcrumb, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {path.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel={text.parentFolder}
              testID="library.back" disabled={loading} onPress={() => { void load(path.slice(0, -1)); }}
              style={styles.folderBack}>
              <SymbolView name="chevron.left" size={19} tintColor={colors.primary} />
            </Pressable>}
            {path.length === 0 && !moving ? <Pressable accessibilityRole="button" accessibilityLabel={text.chooseFolder}
              disabled={loading} onPress={() => { void load([], true); }} style={styles.rootLabel}>
              <SymbolView name="folder" size={20} tintColor={colors.text} />
              <Text numberOfLines={2} style={[styles.breadcrumbText, { color: colors.text }]}>{listing.label}</Text>
              <SymbolView name="chevron.right" size={13} tintColor={colors.text} />
            </Pressable> : <Text numberOfLines={2} style={[styles.breadcrumbText, { color: colors.text }]}>
              {listing.directoryLabel || currentDirectoryName(listing.label, path)}
            </Text>}
            {!moving && <><View style={styles.folderStats}>
              <SymbolView name="folder" size={15} tintColor={colors.text} />
              <Text style={{ color: colors.text }}>{listing.entries.filter((item) => item.kind === 'folder').length}</Text>
              <SymbolView name="video" size={15} tintColor={colors.text} />
              <Text style={{ color: colors.text }}>{listing.entries.filter((item) => item.kind === 'video').length}</Text>
              <SymbolView name="photo" size={15} tintColor={colors.text} />
              <Text style={{ color: colors.text }}>{listing.entries.filter((item) => item.kind === 'photo').length}</Text>
            </View>
            </>}
          </View>
          {listing.partial && <View>
            <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderPartial}</Text>
            <Button title={text.retry} disabled={loading} onPress={() => { void load(path, false, true); }} />
          </View>}
          {restoringTrash.length > 0 && <View style={styles.fileRow}>
            <Button title={text.restoreHere} disabled={!indexed || !!globalMatches || !!moving} onPress={restoreHere} />
            <Button title={text.cancel} onPress={() => router.setParams({ restoreTrash: undefined })} />
          </View>}
          <View style={[styles.fileRow, styles.toolbar]}>
            {(indexed || (partialAccess?.listing === listing && partialAccess.keys.size > 0)) && !globalMatches && !moving && <IconButton symbol={selected ? 'xmark' : 'checkmark.square'}
              label={selected ? text.cancel : text.select} selected={!!selected}
              onPress={() => setSelected(selected ? null : [])} />}
            <View style={styles.toolbarSpacer} />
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
            <View ref={sortButton} collapsable={false}>
              <IconButton symbol="arrow.up.arrow.down" label={text.sort} onPress={chooseSort} />
            </View>
            {!moving && <View ref={gridButton} collapsable={false}>
              <IconButton symbol="square.grid.2x2" label={text.grid} testID="library.layout" onPress={chooseGrid} />
            </View>}
          </View>
          {sortAnchor && <LibrarySortPopover anchor={sortAnchor} text={text} order={order} setOrder={setOrder}
            filter={filter} setFilter={setFilter} foldersOnly={!!moving} onClose={() => setSortAnchor(null)} />}
          {gridAnchor && <LibraryGridPopover anchor={gridAnchor} text={text} columns={columns}
            onSelect={saveGrid} onClose={() => setGridAnchor(null)} />}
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
          <GestureDetector gesture={directorySwipes}>
          <View ref={listViewportRef} collapsable={false} style={{ flex: 1 }} onLayout={(event) => {
            const { x, y, width, height } = event.nativeEvent.layout;
            const next = [x, y, width, height].join(',');
            if (listLayout.current !== next) { listLayout.current = next; ++listGeometryRevision.current; }
          }}>
          <LibraryCellLayer.Provider value={previewIndex === null ? null : Math.floor(previewIndex / currentColumns)}>
          <GestureFlatList ref={listRef} simultaneousWith={directorySwipes} key={currentColumns} testID={`library.layout.${currentColumns}`} numColumns={currentColumns} data={files}
            CellRendererComponent={LibraryCell} extraData={{ previewIndex, visibleIndices }} scrollEnabled={!contextMenuOpen}
            viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
            refreshing={loading} onRefresh={() => { void load(path, false, true); }}
            scrollEventThrottle={16} onScroll={(event) => {
              const y = event.nativeEvent.contentOffset.y;
              const locked = lockedScrollY.current;
              if (locked !== null) {
                // Native momentum can emit scroll events after scrollEnabled changes.
                const correction = lockedScrollCorrection(y, locked);
                if (correction !== null) listRef.current?.scrollToOffset({ offset: correction, animated: false });
                return;
              }
              if (listScrollY.current !== y) { listScrollY.current = y; ++listGeometryRevision.current; }
              if (pendingOffset.current === null) scrollOffsets.current.set(JSON.stringify(path), y);
            }}
            keyExtractor={(item) => 'parentPath' in item ? [...item.parentPath, item.name].join('/') : item.name}
            renderItem={({ item, index }) => <LibraryEntry item={item} ctx={{
              db, path, expand, moving, selected, loading, listing, files, currentColumns, colors, dark, reduceMotion,
              width, windowHeight, listViewportRef, listGeometryRevision, previewIndex: index, previewVisible: visibleIndices.has(index), previewActive: previewIndex === index, setPreviewLayer, setContextMenuOpen,
              text, selection, setFilter, setMoving, setNotice,
              requestRename, requestExtract, requestTrash, requestZip, toggleSelection, inFlight, load, rememberMedia,
              beginMediaReturn: () => beginDisplayMeasurement('mediaReturn', path),
              thumbnailDisplayed, measurementVersion,
            }} />}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={expanding || listing.partial ? undefined : <Text style={{ color: colors.text }}>{text.emptyFolder}</Text>} />
          </LibraryCellLayer.Provider>
          </View>
          </GestureDetector>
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
            : listing.status === 'needs_access' ? text.folderAccess
              : listing.status === 'missing' ? text.folderMissing : text.folderUnavailable}
        </Text>
      )}
    </View>
    <DeleteConfirmationModal
      visible={trashConfirmationEntries !== null}
      permanent={permanentDelete}
      ready={deletePreferenceReady}
      saving={deletePreferenceSaving}
      title={text.moveToTrash}
      trashExplanation={text.moveToTrashExplanation}
      permanentExplanation={text.confirmPurge}
      cancelTitle={text.cancel}
      trashTitle={text.moveToTrash}
      permanentTitle={text.purge}
      onToggle={(value) => { void updatePermanentDelete(value); }}
      onCancel={cancelTrashConfirmation}
      onConfirm={() => { void confirmTrashConfirmation(); }}
    />
    </>
  );
}
