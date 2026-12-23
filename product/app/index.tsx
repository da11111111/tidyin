import { showsDescendantToggle } from '../src/descendantToggle';
import { directoryBackgroundRefresh } from '../src/directoryBackgroundRefresh';
import { useLibraryResults } from '../src/useLibraryResults';
import { usePreviewPrefetch } from '../src/LibraryPreview';
import { useLibraryFileActions } from '../src/useLibraryFileActions';
import { performanceNow, reportException, reportPerformance } from '../src/diagnostics.ts';
import { beginLibraryInterval, traceLibraryButton, traceLibraryEvent } from '../src/libraryInteractionTrace';
import { takePartialSelection } from '../src/selectionListing';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter, useNavigation } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { FlatList as GestureFlatList, GestureDetector, RefreshControl } from 'react-native-gesture-handler';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { Alert, ActivityIndicator, Button, Pressable, Text, TextInput, useWindowDimensions, View, type HostInstance } from 'react-native';

import { LibraryEntry } from '../src/LibraryEntry';
import { createLibraryEntryActionServices } from '../src/libraryEntryActionServices';
import { useLibraryContextOverlay } from '../src/LibraryContextOverlay';
import { useLibraryListScroll } from '../src/useLibraryListScroll';
import { partialAccessFor, useLibraryNavigation } from '../src/useLibraryNavigation';
import { LibraryCell, LibraryCellLayer } from '../src/LibraryCell';
import { useHighlightedEntry } from '../src/useHighlightedEntry';
import { useReduceMotion } from '../src/useReduceMotion';
import { FolderStack } from '../src/FolderStack';
import { DelayedSpinner } from '../src/DelayedSpinner';
import { DirectoryTitle, type ScreenMotion } from '../src/DirectoryTitle';
import { LibrarySortPopover } from '../src/LibrarySortPopover';
import { gridColumns, LibraryGridPopover, type GridColumns } from '../src/LibraryGridPopover';
import type { PopoverAnchor } from '../src/AnchoredPopover';
import { libraryStyles as styles } from '../src/libraryStyles';
import { readSetting, saveSetting } from '../src/database';
import { useLabels } from '../src/labels';
import { IconButton, ui } from '../src/ui';
import { DeleteConfirmationModal } from '../src/DeleteConfirmationModal';
import { useLanguage } from '../src/language';
import { readAndIndex } from '../src/libraryRefresh';
import { searchIndexedFolders } from '../src/searchFolders';
import { createIndexedFolder } from '../src/libraryIndex';
import { MoveSheet } from '../src/MoveSheet';
import { selectionPath, type MoveSelection } from '../src/moveSelection';
import {
  descendantAccessibilityLabel, pickImportFiles, pickImportPhotos,
} from '../src/rootFiles';
import type { ScannedEntry } from '../src/scanPlan';
import type { ZipSelection } from '../src/zipSelection';
import type { LibraryMatch } from '../src/searchLibrary';
import { isReservedTrashPath } from '../src/trashPaths';
import { currentDirectoryName } from '../src/directoryNavigation';
import { useDirectorySwipes } from '../src/useDirectorySwipes';
import { FolderOptimizationModal } from '../src/FolderOptimizationModal';
import { useStatusCard } from '../src/StatusCard';
import { statusDemo } from '../src/statusDemo';
import { combineStatus, type Failure } from '../src/statusSummary';
import { useNotices } from '../src/useNotices';
import { SelectionBar } from '../src/SelectionBar';
import { AddMenuPanel, type AddAction } from '../src/AddMenuPanel';
import { folderScan } from '../src/optimizeSelectedDirectory';
import { partialEntryKey } from '../src/partialDirectoryAccess';

export default function Library() {
  const focused = useIsFocused();
  const { cancel: cancelContextOverlay } = useLibraryContextOverlay();
  useFocusEffect(useCallback(() => () => cancelContextOverlay(), [cancelContextOverlay]));
  const db = useSQLiteContext();
  const entryActionServices = useMemo(() => createLibraryEntryActionServices(db), [db]);
  const router = useRouter();
  const params = useLocalSearchParams<{ restoreTrash?: string; rootChanged?: string; savedFolder?: string; optimizationIncomplete?: string; openFolder?: string; returnTo?: string; highlight?: string }>();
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
  const {
    listRef, listViewportRef, listGeometryRevision, pendingPresses, contextMenuOpen, setContextMenuOpen, isScrollLocked,
    previewIndex, visibleIndices, viewabilityConfig, onViewableItemsChanged, setPreviewLayer,
    onListLayout, onListScroll, onListScrollBeginDrag, onListScrollEndDrag, onListMomentumScrollBegin, onListMomentumScrollEnd,
    resetScrollPosition, settleScrollPosition, clearScrollPositions, queueScrollPosition, restoreScrollPosition, restoreVersion,
  } = useLibraryListScroll<ScannedEntry | LibraryMatch>();
  const notices = useNotices(text);
  const { setNotice } = notices;
  const [moving, setMoving] = useState<readonly MoveSelection[] | null>(null);
  const [selected, setSelected] = useState<readonly ZipSelection[] | null>(null);
  const selectedPaths = useMemo(() => new Set(selected?.map(selectionPath)), [selected]);
  const inFlight = useRef(false);
  const {
    path, listing, loading, indexed, partialAccess, recoveryPending,
    optimization, optimizationCancellable, selectionFailed, load, cancelOptimization, retryDirectory,
    setListing, setIndexed, setPartialAccess, setRecoveryPending, setLoading, rememberMedia, handleDirectorySwipe, goBack, opening, canReturn, returnsElsewhere, resetNavigationHistory,
  } = useLibraryNavigation({
    db, router, params, focused, text, inFlightRef: inFlight, setNotice, beginDisplayMeasurement,
    clearScrollPositions, queueScrollPosition, isScrollLocked,
    resetImports: () => resetTask(),
    startSelection: () => setSelected(null),
    clearResults: () => { setQuery(''); setShowDescendants(false); },
  });
  useLayoutEffect(() => {
    const measurement = displayMeasurement.current;
    if (!measurement || measurement.ready || loading || measurement.path !== JSON.stringify(path)
        || (measurement.columns !== undefined && measurement.columns !== columns) || listing.status !== 'complete') return;
    measurement.ready = true;
    reportPerformance(measurement.stage + 'List', performanceNow() - measurement.started);
  }, [path, columns, loading, listing.status, measurementVersion]);
  useEffect(() => {
    const announce = () => {
      if (folderScan.state() !== 'partial') return;
      setNotice(text.folderPartial);
      folderScan.acknowledge();
    };
    const unsubscribe = folderScan.subscribe(announce);
    // The scan may have finished while this screen was not mounted.
    void Promise.resolve().then(announce);
    return unsubscribe;
  }, [setNotice, text.folderPartial]);
  useEffect(() => {
    if (!loading) return restoreScrollPosition();
  }, [loading, path, restoreScrollPosition, restoreVersion]);

  const [leavingPaths, setLeavingPaths] = useState<ReadonlySet<string> | null>(null);
  const { query, setQuery, searchOpen, setSearchOpen, 
    filter, setFilter, order, setOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files, searchingBelow, searchPartial } = useLibraryResults({
      db, path, listing, indexed, leavingPaths,
    });
  usePreviewPrefetch(listing.status === 'complete' ? listing.rootId : '', path, files, focused && !loading);
  const currentColumns = columns;
  useLayoutEffect(() => { resetScrollPosition(); }, [currentColumns, resetScrollPosition]);
  const partialListing = listing.status === 'complete' && listing.partial;
  useEffect(() => {
    traceLibraryEvent('listState', { count: files.length, columns: currentColumns, loading,
      visible: focused, partial: partialListing, active: contextMenuOpen, selected: !!selected });
  }, [files.length, currentColumns, loading, focused, partialListing, contextMenuOpen, selected]);
  const [created, setCreated] = useState<{ folder: string; name: string }>();
  const { importFiles, requestZip, requestExtract, requestTrash,
    restoreHere, runChange, toggleSelection: toggleSelectionAction, requestFolder, requestRename,
    trashConfirmationEntries, permanentDelete, networkDelete, deletePreferenceReady, deletePreferenceSaving,
    updatePermanentDelete, cancelTrashConfirmation, confirmTrashConfirmation,
    task, resetTask } = useLibraryFileActions({
      db, text, path, listing, indexed, restoringTrash, clearRestoringTrash: () => router.setParams({ restoreTrash: undefined }),
      inFlight, selected, selection, setSelected, setMoving, setListing, setIndexed, setRecoveryPending, setLoading, setNotice,
      onRefreshed: (result) => setPartialAccess(partialAccessFor(result)),
      setLeavingPaths,
      onCreated: (folder, name) => setCreated({ folder: folder.join('/') || '/', name }),
    });

  const selectionMeasurement = useRef<((ready: boolean) => void) | null>(null);
  const toggleSelection = (item: ScannedEntry | LibraryMatch) => {
    selectionMeasurement.current?.(false);
    selectionMeasurement.current = beginLibraryInterval('itemPress');
    toggleSelectionAction(item);
  };
  useLayoutEffect(() => {
    const measurement = selectionMeasurement.current;
    if (!measurement) return;
    selectionMeasurement.current = null;
    measurement(true);
  }, [selected]);
  // Favorites and history change this setting too.
  useFocusEffect(useCallback(() => {
    let active = true;
    void readSetting(db, 'libraryColumns').then((value) => {
      const saved = gridColumns.find((choice) => choice === value);
      if (active && saved) setColumns(saved);
    }).catch((error) => { reportException('index', 'readLayout', error);});
    return () => { active = false; };
  }, [db]));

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

  useEffect(() => {
    if (params.rootChanged !== '1' || inFlight.current) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      router.setParams({ rootChanged: undefined, savedFolder: undefined, optimizationIncomplete: undefined });
      resetNavigationHistory();
      void load([], false, false, takePartialSelection()).then(() => {
        if (params.optimizationIncomplete === '1') setNotice(text.folderPartial);
      });
    });
    return () => { active = false; };
  }, [params.rootChanged, params.optimizationIncomplete, load, router, loading, text.folderPartial, resetNavigationHistory, setNotice]);

  const { highlighted, onScrollToIndexFailed } = useHighlightedEntry({
    requested: params.highlight ?? created?.name, folder: params.openFolder ?? created?.folder, path, ready: !loading && listing.status === 'complete',
    files, columns: currentColumns, listRef,
  });

  const navigation = useNavigation();
  useEffect(() => (navigation as unknown as { addListener: (event: 'tabPress', listener: () => void) => () => void })
    .addListener('tabPress', () => {
      if (!navigation.isFocused() || !path.length || inFlight.current) return;
      setSelected(null);
      setQuery('');
      setSearchOpen(false);
      void load([]);
    }), [navigation, path, load, inFlight, setSelected, setQuery, setSearchOpen]);

  const swipesAllowed = !contextMenuOpen && !loading && listing.status === 'complete' && !selected && !searchOpen
    && !expanding && !sortAnchor && !gridAnchor && !restoringTrash.length;
  const nativeBack = path.length > 0 && !returnsElsewhere;
  const directorySwipes = useDirectorySwipes(swipesAllowed, nativeBack, handleDirectorySwipe);

  function chooseSort() {
    sortButton.current?.measureInWindow((x, y, width, height) => setSortAnchor({ x, y, width, height }));
  }

  function selection(item: ScannedEntry | LibraryMatch): ZipSelection | null {
    if (listing.status !== 'complete' || expanding || !item.stableIdentity) return null;
    if (!indexed && !(listing.partial && partialAccess?.listing === listing && partialAccess.keys.has(partialEntryKey(item)))) return null;
    const parent = 'parentPath' in item ? item.parentPath : path;
    if (isReservedTrashPath([...parent, item.name])) return null;
    if (expand && !currentTree?.editable.has(parent.join('/'))) return null;
    return { rootId: listing.rootId, path: parent, name: item.name, expectedIdentity: item.stableIdentity, kind: item.kind };
  }

  const renderEntry = (item: ScannedEntry | LibraryMatch, index: number) => <LibraryEntry item={item} ctx={{
              highlighted: item === highlighted,
              entryActionServices, path, expand, selected, selectedPaths, loading, listing, files, currentColumns, colors, dark, reduceMotion,
              width, windowHeight, listViewportRef, listGeometryRevision, pendingPresses, previewIndex: index, previewVisible: visibleIndices.has(index), previewActive: previewIndex === index, setPreviewLayer, setContextMenuOpen,
              text, selection, setFilter, setMoving, setNotice,
              requestRename, requestExtract, requestTrash, requestZip, toggleSelection, inFlight, load, rememberMedia,
              beginMediaReturn: () => beginDisplayMeasurement('mediaReturn', path),
              thumbnailDisplayed, measurementVersion, closeSearch: () => { setQuery(''); setSearchOpen(false); },
              reveal: searchOpen && query.trim() ? (parent, name) => {
                router.setParams({ openFolder: parent.join('/') || '/', highlight: name });
              } : undefined,
            }} />;

  const [addOpen, setAddOpen] = useState(false);
  const [pulled, setPulled] = useState(false);
  const [screenMotion, setScreenMotion] = useState<ScreenMotion | null>(null);
  const [swipedFrom, setSwipedFrom] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  // The list's own buttons for a subfolder go as soon as the way back starts, not when it ends.
  if (leaving !== null && leaving !== JSON.stringify(path)) setLeaving(null);
  const returning = leaving !== null || swipedFrom === JSON.stringify(path);
  const settleSwipe = useCallback(() => setSwipedFrom(null), []);
  const [hiddenPartial, setHiddenPartial] = useState<typeof listing>();
  const [hiddenRecovery, setHiddenRecovery] = useState(false);
  if (hiddenRecovery && !recoveryPending) setHiddenRecovery(false);
  // Conditions that last until they are fixed or closed.
  const standing: Failure[] = [
    ...(listing.status === 'complete' && listing.partial && hiddenPartial !== listing ? [{
      key: 'partial', title: text.folderPartial, detail: '', dismiss: () => setHiddenPartial(listing),
      actions: [{ label: text.retry, primary: true,
        onPress: traceLibraryButton('buttonRetry', () => { void load(path, false, true); }) }],
    }] : []),
    ...(recoveryPending && !hiddenRecovery ? [{
      key: 'recovery', title: text.renamePending, detail: '', actions: [], dismiss: () => setHiddenRecovery(true),
    }] : []),
  ];
  const demo = useSyncExternalStore(statusDemo.subscribe, statusDemo.state);
  const status = useStatusCard(
    combineStatus(demo ?? task, [...standing, ...notices.failures], notices.succeeded, text.backgroundOrganized), text, true);
  if (addOpen && (loading || !focused)) setAddOpen(false);
  const pickAdd = (run: () => void) => () => { setAddOpen(false); run(); };
  const addActions: AddAction[] = indexed && !expanding ? [
    { symbol: 'folder.badge.plus', label: text.createFolder, onPress: pickAdd(requestFolder) },
    { symbol: 'photo.badge.plus', label: text.addPhotoShort, onPress: pickAdd(() => { void importFiles(pickImportPhotos); }) },
    { symbol: 'doc.badge.plus', label: text.addFileShort, onPress: pickAdd(() => { void importFiles(pickImportFiles, false, true); }) },
  ] : [];

  return (
    <>
    <View style={[styles.page, { backgroundColor: colors.background }]}
      onStartShouldSetResponderCapture={() => {
        traceLibraryEvent('pressIn', { selected: !!selected, active: true, ready: true });
        return false;
      }}>
      <FolderOptimizationModal progress={optimization} title={text.optimizingFolder} checking={text.checkingFolder}
        cancelLabel={text.cancel} onCancel={optimizationCancellable ? cancelOptimization : undefined} />
      <View style={styles.header} {...status.header}>
        {searchOpen ? <>
          <View style={[styles.searchBar, { backgroundColor: colors.card }]}>
            <SymbolView name="magnifyingglass" size={16} tintColor="#8E8E93" />
            <TextInput autoFocus value={query} onChangeText={(value) => { setQuery(value); setNotice(''); }}
              returnKeyType="search" clearButtonMode="always" autoCorrect={false} autoCapitalize="none"
              placeholder={text.search} placeholderTextColor="#8E8E93" accessibilityLabel={text.findInFolder}
              testID="library.search-field" style={[styles.searchInput, { color: colors.text }]} />
          </View>
          <Pressable accessibilityRole="button" testID="library.search-cancel" style={styles.searchCancel}
            onPress={traceLibraryButton('buttonSearch', () => { setQuery(''); setSearchOpen(false); })}>
            <Text style={{ color: colors.primary, fontSize: 16 }}>{text.cancel}</Text>
          </Pressable>
        </> : <>
          <Text accessibilityRole="header" testID="screen.library" style={[ui.heading, styles.brand, { color: colors.text }]}>
            tidyin
          </Text>
          {status.card}
          <View style={{ flex: 1 }} />
          <IconButton symbol="magnifyingglass" label={text.search} onPress={traceLibraryButton('buttonSearch', () => {
            setAddOpen(false);
            setSearchOpen(true);
          })} />
          <IconButton symbol={addOpen ? 'xmark' : 'plus'} label={addOpen ? text.cancel : text.add}
            onPress={traceLibraryButton('buttonAdd', () => setAddOpen((value) => !value))} disabled={loading} />
        </>}
      </View>
      {listing.status !== 'complete' && !loading && <Button title={text.chooseFolder} onPress={traceLibraryButton('buttonChooseFolder', () => { void load([], true); })} />}
      {!loading && listing.status !== 'complete' && listing.status !== 'unselected' &&
        <Button title={text.retry} testID="library.retry" onPress={traceLibraryButton('buttonRetry', () => {
          retryDirectory();
        })} />}
      {!loading && listing.status !== 'complete' && (path.length > 0 || canReturn) && <Pressable accessibilityRole="button"
        accessibilityLabel={text.parentFolder} testID="library.back" onPress={traceLibraryButton('buttonBack', goBack)}
        style={styles.folderBack}>
        <SymbolView name="chevron.left" size={19} tintColor={colors.primary} />
      </Pressable>}
      {selectionFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderAccess}</Text>}
      {/* Only while there is no list yet: replacing one would rebuild every folder screen. */}
      {loading && listing.status !== 'complete' ? <DelayedSpinner /> : listing.status === 'complete' ? (
        <>
          <View style={[styles.breadcrumb, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <DirectoryTitle path={path} motion={screenMotion} swiped={swipedFrom} onSettled={settleSwipe} cover={colors.card}
              counts={<View style={styles.folderStats}>
              {(['folder', 'video', 'photo'] as const).map((kind) => {
                const count = listing.entries.filter((item) => item.kind === kind).length;
                return count > 0 && <View key={kind} style={styles.folderStat}>
                  <SymbolView name={kind} size={15} tintColor={colors.text} />
                  <Text style={{ color: colors.text }}>{count}</Text>
                </View>;
              })}
            </View>}
              hasBack={path.length > 0 || canReturn} back={<Pressable accessibilityRole="button" accessibilityLabel={text.parentFolder}
              testID="library.back" disabled={loading} onPress={traceLibraryButton('buttonBack', () => { setSearchOpen(false); setQuery(''); goBack(); })}
              style={styles.folderBack}>
              <SymbolView name="chevron.left" size={19} tintColor={colors.primary} />
            </Pressable>}>
            {path.length === 0 ? <Pressable accessibilityRole="button" accessibilityLabel={text.chooseFolder}
              disabled={loading} onPress={traceLibraryButton('buttonRoot', () => { void load([], true); })} style={styles.rootLabel}>
              <SymbolView name="folder" size={20} tintColor={colors.text} />
              <Text numberOfLines={2} style={[styles.breadcrumbText, styles.rootName, { color: colors.text }]}>{listing.label}</Text>
              <SymbolView name="chevron.right" size={13} tintColor={colors.text} />
            </Pressable> : <Text numberOfLines={2} style={[styles.breadcrumbText, { color: colors.text }]}>
              {listing.directoryLabel || currentDirectoryName(listing.label, path)}
            </Text>}
            </DirectoryTitle>
          </View>
          {restoringTrash.length > 0 && <View style={styles.fileRow}>
            <Button title={text.restoreHere} disabled={!indexed} onPress={traceLibraryButton('buttonRestore', restoreHere)} />
            <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => router.setParams({ restoreTrash: undefined }))} />
          </View>}
          <View style={[styles.fileRow, styles.toolbar]}>
            {(indexed || (partialAccess?.listing === listing && partialAccess.keys.size > 0)) && <IconButton symbol={selected ? 'xmark' : 'checkmark.square'}
              label={selected ? text.cancel : text.select} selected={!!selected}
              onPress={traceLibraryButton('buttonSelect', () => { directoryBackgroundRefresh.cancel(); setSelected(selected ? null : []); })} />}
            <View style={styles.toolbarSpacer} />
            {showsDescendantToggle(listing, path.length, returning, showDescendants) && (
              <Pressable accessibilityRole="switch" accessibilityLabel={descendantAccessibilityLabel(language) ?? text.showDescendants}
                accessibilityState={{ checked: showDescendants }}
                testID="library.descendants-toggle" style={styles.selectBox}
                onPress={traceLibraryButton('buttonDescendants', () => {
                  setExpanded(null);
                  setShowDescendants(!showDescendants);
                })}>
                <SymbolView name={showDescendants ? 'book' : 'book.closed'} size={24}
                  tintColor={showDescendants ? colors.primary : colors.text} />
              </Pressable>
            )}
            <View ref={sortButton} collapsable={false}>
              <IconButton symbol="arrow.up.arrow.down" label={text.sort} onPress={() => traceLibraryButton('buttonSort', () => chooseSort())()} />
            </View>
            <View ref={gridButton} collapsable={false}>
              <IconButton symbol="square.grid.2x2" label={text.grid} testID="library.layout" onPress={() => traceLibraryButton('buttonGrid', () => chooseGrid())()} />
            </View>
          </View>
          {sortAnchor && <LibrarySortPopover anchor={sortAnchor} text={text} order={order} setOrder={setOrder}
            filter={filter} setFilter={setFilter} onClose={() => setSortAnchor(null)} />}
          {gridAnchor && <LibraryGridPopover anchor={gridAnchor} text={text} columns={columns}
            onSelect={saveGrid} onClose={() => setGridAnchor(null)} />}
          {searchOpen && !!query.trim() && !expanding && !searchingBelow && <Text style={[ui.muted, { color: colors.text }]}>{text.itemCount(files.length)}</Text>}
          {(expanding || searchingBelow) && <ActivityIndicator />}
          {(currentTree?.partial || searchPartial) && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.searchPartial}</Text>}
          {/* A column change builds a new list; rebuild its gesture wrapper with it, as on first display. */}
          <GestureDetector key={currentColumns} gesture={directorySwipes}>
          <View ref={listViewportRef} collapsable={false} style={{ flex: 1, marginHorizontal: -12 }} onLayout={onListLayout}>
          <FolderStack root={listing.status === 'complete' ? listing.rootId : ''} path={path} background={colors.background}
            nativeBack={nativeBack && swipesAllowed} onBack={goBack} onMotion={setScreenMotion} onSwiped={setSwipedFrom} onLeaving={setLeaving} render={() => <>
          <LibraryCellLayer.Provider value={previewIndex === null ? null : Math.floor(previewIndex / currentColumns)}>
          <GestureFlatList ref={(list) => { listRef.current = list; }} simultaneousWith={directorySwipes} key={currentColumns} testID={`library.layout.${currentColumns}`} numColumns={currentColumns} data={files}
            CellRendererComponent={LibraryCell} extraData={{ previewIndex, visibleIndices, highlighted }} scrollEnabled={!contextMenuOpen}
            onScrollToIndexFailed={onScrollToIndexFailed}
            initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5}
            viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
            refreshControl={<RefreshControl refreshing={pulled} tintColor={colors.text}
              onRefresh={() => { setPulled(true); void load(path, false, true).finally(() => setPulled(false)); }} />}
            scrollEventThrottle={16} onScrollBeginDrag={onListScrollBeginDrag} onScrollEndDrag={(event) => { settleScrollPosition(path, event); onListScrollEndDrag(); }}
            onMomentumScrollBegin={onListMomentumScrollBegin} onMomentumScrollEnd={(event) => { settleScrollPosition(path, event); onListMomentumScrollEnd(); }} onScroll={(event) => onListScroll(path, event)}
            keyExtractor={(item) => 'parentPath' in item ? [...item.parentPath, item.name].join('/') : item.name}
            renderItem={({ item, index }) => renderEntry(item, index)}
            keyboardShouldPersistTaps="handled"
            // Keep the last row reachable above the floating selection bar.
            contentContainerStyle={selected ? { paddingBottom: 80 } : undefined}
            ListEmptyComponent={expanding || listing.partial ? undefined : opening ? <DelayedSpinner /> : <Text style={{ color: colors.text }}>{text.emptyFolder}</Text>} />
          </LibraryCellLayer.Provider>
            </>} />
          {selected && <SelectionBar count={selected.length} countLabel={text.itemCount(selected.length)} actions={[
            { symbol: 'folder', label: text.move, onPress: traceLibraryButton('buttonMove', () => setMoving(selected)) },
            { symbol: 'doc.zipper', label: text.compress, testID: 'library.compress', onPress: traceLibraryButton('buttonCompress', () => requestZip()) },
            { symbol: 'trash', label: text.moveToTrash, destructive: true, onPress: traceLibraryButton('buttonTrash', () => requestTrash(selected)) },
          ]} />}
          </View>
          </GestureDetector>
          {!!moving?.length && <MoveSheet items={moving} start={path} text={text} onCancel={traceLibraryButton('buttonCancel', () => setMoving(null))}
            read={async (target) => (await readAndIndex(db, target, moving[0].rootId, { useCache: true })).listing}
            search={(under, name) => searchIndexedFolders(db, moving[0].rootId, under, name)}
            createFolder={async (target, name) => {
              const result = await createIndexedFolder(db, moving[0].rootId, target, name)
                .catch((error) => { reportException('index', 'createFolder', error); return 'blocked' as const; });
              if (result !== 'committed') Alert.alert(text.createFolder, text.renameBlocked);
              return result === 'committed';
            }}
            onMove={(target) => { traceLibraryButton('buttonMoveHere', () => { setMoving(null); runChange(moving, undefined, target); })(); }} />}
        </>
      ) : (
        <Text style={{ color: colors.text }}>
          {listing.status === 'unselected' ? text.chooseFolderHint
            : listing.status === 'needs_access' ? text.folderAccess
              : listing.status === 'missing' ? text.folderMissing : text.folderUnavailable}
        </Text>
      )}
      {status.panel}
      <AddMenuPanel open={addOpen} top={status.headerBottom} actions={addActions} emptyText={text.addUnavailable}
        closeLabel={text.cancel} onClose={() => setAddOpen(false)} />
    </View>
    <DeleteConfirmationModal
      visible={trashConfirmationEntries !== null}
      permanent={networkDelete || permanentDelete}
      locked={networkDelete}
      ready={deletePreferenceReady}
      saving={deletePreferenceSaving}
      title={networkDelete ? text.purge : text.moveToTrash}
      trashExplanation={text.moveToTrashExplanation}
      permanentExplanation={networkDelete ? text.networkDeleteExplanation : text.confirmPurge}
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
