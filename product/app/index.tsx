import { directoryBackgroundRefresh } from '../src/directoryBackgroundRefresh';
import { useLibraryResults } from '../src/useLibraryResults';
import { usePreviewPrefetch } from '../src/LibraryPreview';
import { useLibraryFileActions } from '../src/useLibraryFileActions';
import { performanceNow, reportException, reportPerformance } from '../src/diagnostics.ts';
import { beginLibraryInterval, traceLibraryButton, traceLibraryEvent } from '../src/libraryInteractionTrace';
import { takePartialSelection } from '../src/selectionListing';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { FlatList as GestureFlatList, GestureDetector } from 'react-native-gesture-handler';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Animated, Button, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View, type HostInstance } from 'react-native';

import { LibraryEntry } from '../src/LibraryEntry';
import { createLibraryEntryActionServices } from '../src/libraryEntryActionServices';
import { useLibraryContextOverlay } from '../src/LibraryContextOverlay';
import { useLibraryListScroll } from '../src/useLibraryListScroll';
import { partialAccessFor, useLibraryNavigation } from '../src/useLibraryNavigation';
import { LibraryCell, LibraryCellLayer } from '../src/LibraryCell';
import { useHighlightedEntry } from '../src/useHighlightedEntry';
import { useReduceMotion } from '../src/useReduceMotion';
import { useSwipeSlide } from '../src/useSwipeSlide';
import { LibrarySortPopover } from '../src/LibrarySortPopover';
import { gridColumns, LibraryGridPopover, type GridColumns } from '../src/LibraryGridPopover';
import type { PopoverAnchor } from '../src/AnchoredPopover';
import { libraryStyles as styles } from '../src/libraryStyles';
import { readSetting, saveSetting } from '../src/database';
import { useLabels } from '../src/labels';
import { IconButton, ui } from '../src/ui';
import { DeleteConfirmationModal } from '../src/DeleteConfirmationModal';
import { useLanguage } from '../src/language';
import { buildMoveTargets, selectionPath, type MoveSelection } from '../src/moveSelection';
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
  const params = useLocalSearchParams<{ restoreTrash?: string; rootChanged?: string; optimizationIncomplete?: string; openFolder?: string; returnTo?: string; highlight?: string }>();
  const restoringTrash = typeof params.restoreTrash === 'string' && /^[a-f0-9,]+$/.test(params.restoreTrash)
    ? params.restoreTrash.split(',') : [];
  const text = useLabels();
  const { language } = useLanguage();
  const { colors, dark } = useTheme();
  const { width, height: windowHeight } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const [measuredRow, setMeasuredRow] = useState<{ columns: number; height: number }>();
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
    setListing, setIndexed, setPartialAccess, setRecoveryPending, setLoading, rememberMedia, handleDirectorySwipe, goBack, canReturn, swipeFolder, resetNavigationHistory,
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

  const { query, setQuery, searchOpen, setSearchOpen, 
    filter, setFilter, order, setOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files } = useLibraryResults({
      db, path, listing, indexed, moving,
    });
  usePreviewPrefetch(listing.status === 'complete' ? listing.rootId : '', path, files, focused && !loading);
  const currentColumns = moving ? 1 : columns;
  useLayoutEffect(() => { resetScrollPosition(); }, [currentColumns, resetScrollPosition]);
  const partialListing = listing.status === 'complete' && listing.partial;
  useEffect(() => {
    traceLibraryEvent('listState', { count: files.length, columns: currentColumns, loading,
      visible: focused, partial: partialListing, active: contextMenuOpen, selected: !!selected });
  }, [files.length, currentColumns, loading, focused, partialListing, contextMenuOpen, selected]);
  const { importFiles, requestZip, requestExtract, requestTrash,
    restoreHere, runChange, toggleSelection: toggleSelectionAction, requestFolder, requestRename,
    trashConfirmationEntries, permanentDelete, networkDelete, deletePreferenceReady, deletePreferenceSaving,
    updatePermanentDelete, cancelTrashConfirmation, confirmTrashConfirmation,
    task, resetTask } = useLibraryFileActions({
      db, text, path, listing, indexed, restoringTrash, clearRestoringTrash: () => router.setParams({ restoreTrash: undefined }),
      inFlight, selected, selection, setSelected, setMoving, setListing, setIndexed, setRecoveryPending, setLoading, setNotice,
      onRefreshed: (result) => setPartialAccess(partialAccessFor(result)),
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
      router.setParams({ rootChanged: undefined, optimizationIncomplete: undefined });
      resetNavigationHistory();
      void load([], false, false, takePartialSelection()).then(() => {
        if (params.optimizationIncomplete === '1') setNotice(text.folderPartial);
      });
    });
    return () => { active = false; };
  }, [params.rootChanged, params.optimizationIncomplete, load, router, loading, text.folderPartial, resetNavigationHistory, setNotice]);

  const { highlighted, onScrollToIndexFailed } = useHighlightedEntry({
    requested: params.highlight, folder: params.openFolder, path, ready: !loading && listing.status === 'complete',
    files, columns: currentColumns, listRef,
  });

  const swipe = useSwipeSlide<ScannedEntry | LibraryMatch>({
    root: listing.status === 'complete' ? listing.rootId : '', path, files,
    ready: !loading && listing.status === 'complete', width, reduceMotion,
    targetOf: swipeFolder, commit: handleDirectorySwipe,
  });
  const directorySwipes = useDirectorySwipes(
    !contextMenuOpen && !loading && listing.status === 'complete' && !moving && !selected && !searchOpen
      && !expanding && !sortAnchor && !gridAnchor && !restoringTrash.length,
    swipe.drag, swipe.release,
  );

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

  // Also draws the folder beside this one while it is being swiped to.
  const renderEntry = (item: ScannedEntry | LibraryMatch, index: number, peeked?: readonly string[]) => <LibraryEntry item={item} ctx={{
              highlighted: !peeked && item === highlighted,
              entryActionServices, path: peeked ?? path, expand, moving, selected, selectedPaths, loading, listing, files, currentColumns, colors, dark, reduceMotion,
              width, windowHeight, listViewportRef, listGeometryRevision, pendingPresses, previewIndex: index, previewVisible: peeked ? true : visibleIndices.has(index), previewActive: !peeked && previewIndex === index, setPreviewLayer, setContextMenuOpen,
              text, selection, setFilter, setMoving, setNotice,
              requestRename, requestExtract, requestTrash, requestZip, toggleSelection, inFlight, load, rememberMedia,
              beginMediaReturn: () => beginDisplayMeasurement('mediaReturn', path),
              thumbnailDisplayed, measurementVersion, closeSearch: () => { setQuery(''); setSearchOpen(false); },
            }} />;

  const { peek } = swipe;
  // Only the rows that show on screen: building the whole list made the swipe heavy.
  // Measured from a drawn row; until then an estimate from the column width.
  const peekRowHeight = measuredRow?.columns === currentColumns ? measuredRow.height : width / currentColumns * 1.3;
  const peekTop = peek ? Math.floor(peek.offset / peekRowHeight) : 0;
  const peekRows = peek ? Array.from({ length: Math.ceil(windowHeight / peekRowHeight) + 1 }, (_, row) => {
    const index = (peekTop + row) * currentColumns;
    return { index, items: peek.files.slice(index, index + currentColumns) };
  }).filter((row) => row.items.length) : [];
  const peekLayer = peek && <Animated.View pointerEvents="none" accessibilityElementsHidden
    style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, overflow: 'hidden', backgroundColor: colors.background }, {
      transform: [{ translateX: peek.direction === 'right'
        ? swipe.x.interpolate({ inputRange: [0, width], outputRange: [-width * 0.3, 0], extrapolate: 'clamp' })
        : swipe.x.interpolate({ inputRange: [-width, 0], outputRange: [0, width], extrapolate: 'clamp' }) }],
    }]}>
    {/* A scroll view, like the list: inside a bounded box the rows would be squeezed onto each other. */}
    <ScrollView scrollEnabled={false}>
    <View style={{ transform: [{ translateY: peek ? peekTop * peekRowHeight - peek.offset : 0 }] }}>
    {peekRows.map((row, position) => <View key={peek.path.join('/') + row.index} style={{ flexDirection: 'row' }}
      onLayout={position ? undefined : (event) => {
        const height = event.nativeEvent.layout.height;
        if (height > 0 && height !== peekRowHeight) setMeasuredRow({ columns: currentColumns, height });
      }}>
      {/* Directly in the row, as in the list: a wrapper here collapses the row height. */}
      {row.items.map((item, position) => <Fragment key={item.name}>
        {renderEntry(item, row.index + position, peek.path)}
      </Fragment>)}
    </View>)}
    </View>
    </ScrollView>
  </Animated.View>;

  const [addOpen, setAddOpen] = useState(false);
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
  const status = useStatusCard(
    combineStatus(task, [...standing, ...notices.failures], notices.succeeded, text.backgroundOrganized), text, !moving);
  if (addOpen && (loading || !focused || !!moving)) setAddOpen(false);
  const pickAdd = (run: () => void) => () => { setAddOpen(false); run(); };
  const addActions: AddAction[] = indexed && !moving && !expanding ? [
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
          <Text accessibilityRole="header" testID="screen.library" style={[ui.heading, moving ? styles.movingTitle : styles.brand, { color: colors.text }]}>
            {moving ? text.move : 'tidyin'}
          </Text>
          {status.card}
          {!moving && <View style={{ flex: 1 }} />}
          <IconButton symbol="magnifyingglass" label={text.search} onPress={traceLibraryButton('buttonSearch', () => {
            setAddOpen(false);
            setSearchOpen(true);
          })} />
          {!moving && <IconButton symbol={addOpen ? 'xmark' : 'plus'} label={addOpen ? text.cancel : text.add}
            onPress={traceLibraryButton('buttonAdd', () => setAddOpen((value) => !value))} disabled={loading} />}
        </>}
        {moving && !searchOpen && <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => setMoving(null))} />}
      </View>
      {!moving && listing.status !== 'complete' && <Button title={text.chooseFolder} disabled={loading} onPress={traceLibraryButton('buttonChooseFolder', () => { void load([], true); })} />}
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
      {loading ? <ActivityIndicator /> : listing.status === 'complete' ? (
        <>
          <View style={[styles.breadcrumb, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {(path.length > 0 || canReturn) && <Pressable accessibilityRole="button" accessibilityLabel={text.parentFolder}
              testID="library.back" disabled={loading} onPress={traceLibraryButton('buttonBack', () => { setSearchOpen(false); setQuery(''); if (searchOpen) goBack(); else swipe.back(); })}
              style={styles.folderBack}>
              <SymbolView name="chevron.left" size={19} tintColor={colors.primary} />
            </Pressable>}
            {path.length === 0 && !moving ? <Pressable accessibilityRole="button" accessibilityLabel={text.chooseFolder}
              disabled={loading} onPress={traceLibraryButton('buttonRoot', () => { void load([], true); })} style={styles.rootLabel}>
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
          {restoringTrash.length > 0 && <View style={styles.fileRow}>
            <Button title={text.restoreHere} disabled={!indexed || !!moving} onPress={traceLibraryButton('buttonRestore', restoreHere)} />
            <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => router.setParams({ restoreTrash: undefined }))} />
          </View>}
          <View style={[styles.fileRow, styles.toolbar]}>
            {(indexed || (partialAccess?.listing === listing && partialAccess.keys.size > 0)) && !moving && <IconButton symbol={selected ? 'xmark' : 'checkmark.square'}
              label={selected ? text.cancel : text.select} selected={!!selected}
              onPress={traceLibraryButton('buttonSelect', () => { directoryBackgroundRefresh.cancel(); setSelected(selected ? null : []); })} />}
            <View style={styles.toolbarSpacer} />
            {path.length > 0 && !moving && (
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
            {!moving && <View ref={gridButton} collapsable={false}>
              <IconButton symbol="square.grid.2x2" label={text.grid} testID="library.layout" onPress={() => traceLibraryButton('buttonGrid', () => chooseGrid())()} />
            </View>}
          </View>
          {sortAnchor && <LibrarySortPopover anchor={sortAnchor} text={text} order={order} setOrder={setOrder}
            filter={filter} setFilter={setFilter} foldersOnly={!!moving} onClose={() => setSortAnchor(null)} />}
          {gridAnchor && <LibraryGridPopover anchor={gridAnchor} text={text} columns={columns}
            onSelect={saveGrid} onClose={() => setGridAnchor(null)} />}
          {moving && indexed && <Button title={text.createFolder} onPress={traceLibraryButton('buttonCreateFolder', requestFolder)} />}
          {searchOpen && !!query.trim() && !expanding && <Text style={[ui.muted, { color: colors.text }]}>{text.itemCount(files.length)}</Text>}
          {expanding && <ActivityIndicator />}
          {currentTree?.partial && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.searchPartial}</Text>}
          {/* A column change builds a new list; rebuild its gesture wrapper with it, as on first display. */}
          <GestureDetector key={currentColumns} gesture={directorySwipes}>
          <View ref={listViewportRef} collapsable={false} style={{ flex: 1, marginHorizontal: -12 }} onLayout={onListLayout}>
          {peek?.direction === 'right' && peekLayer}
          <Animated.View style={[{ flex: 1, backgroundColor: colors.background }, peek && { transform: [{ translateX: peek.direction === 'right'
            ? swipe.x : swipe.x.interpolate({ inputRange: [-width, 0], outputRange: [-width * 0.3, 0], extrapolate: 'clamp' }) }] }]}>
          <LibraryCellLayer.Provider value={previewIndex === null ? null : Math.floor(previewIndex / currentColumns)}>
          <GestureFlatList ref={listRef} simultaneousWith={directorySwipes} key={currentColumns} testID={`library.layout.${currentColumns}`} numColumns={currentColumns} data={files}
            CellRendererComponent={LibraryCell} extraData={{ previewIndex, visibleIndices, highlighted }} scrollEnabled={!contextMenuOpen}
            onScrollToIndexFailed={onScrollToIndexFailed}
            initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5}
            viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
            refreshing={loading} onRefresh={() => { void load(path, false, true); }}
            scrollEventThrottle={16} onScrollBeginDrag={onListScrollBeginDrag} onScrollEndDrag={(event) => { settleScrollPosition(path, event); onListScrollEndDrag(); }}
            onMomentumScrollBegin={onListMomentumScrollBegin} onMomentumScrollEnd={(event) => { settleScrollPosition(path, event); onListMomentumScrollEnd(); }} onScroll={(event) => { swipe.rememberOffset(path, event.nativeEvent.contentOffset.y); onListScroll(path, event); }}
            keyExtractor={(item) => 'parentPath' in item ? [...item.parentPath, item.name].join('/') : item.name}
            renderItem={({ item, index }) => renderEntry(item, index)}
            keyboardShouldPersistTaps="handled"
            // Keep the last row reachable above the floating selection bar.
            contentContainerStyle={!moving && selected ? { paddingBottom: 80 } : undefined}
            ListEmptyComponent={expanding || listing.partial ? undefined : <Text style={{ color: colors.text }}>{text.emptyFolder}</Text>} />
          </LibraryCellLayer.Provider>
          {!moving && selected && <SelectionBar count={selected.length} countLabel={text.itemCount(selected.length)} actions={[
            { symbol: 'folder', label: text.move, onPress: traceLibraryButton('buttonMove', () => { setFilter('all'); setMoving(selected); }) },
            { symbol: 'doc.zipper', label: text.compress, testID: 'library.compress', onPress: traceLibraryButton('buttonCompress', () => requestZip()) },
            { symbol: 'trash', label: text.moveToTrash, destructive: true, onPress: traceLibraryButton('buttonTrash', () => requestTrash(selected)) },
          ]} />}
          </Animated.View>
          {peek?.direction === 'left' && peekLayer}
          </View>
          </GestureDetector>
          {moving && <Button title={text.moveHere} testID="library.move-here"
            disabled={loading || !indexed || listing.rootId !== moving[0]?.rootId || !buildMoveTargets(moving, path)}
            onPress={traceLibraryButton('buttonMoveHere', () => runChange(moving))} />}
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
