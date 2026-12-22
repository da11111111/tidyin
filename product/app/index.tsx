import { directoryBackgroundRefresh } from '../src/directoryBackgroundRefresh';
import { useLibraryResults } from '../src/useLibraryResults';
import { useLibraryFileActions } from '../src/useLibraryFileActions';
import { performanceNow, reportException, reportPerformance } from '../src/diagnostics.ts';
import { beginLibraryInterval, traceLibraryButton, traceLibraryEvent } from '../src/libraryInteractionTrace';
import { takePartialSelection } from '../src/selectionListing';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { FlatList as GestureFlatList, GestureDetector } from 'react-native-gesture-handler';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { ActionSheetIOS, ActivityIndicator, Button, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View, type HostInstance } from 'react-native';

import { LibraryEntry } from '../src/LibraryEntry';
import { createLibraryEntryActionServices } from '../src/libraryEntryActionServices';
import { useLibraryContextOverlay } from '../src/LibraryContextOverlay';
import { useLibraryListScroll } from '../src/useLibraryListScroll';
import { partialAccessFor, useLibraryNavigation } from '../src/useLibraryNavigation';
import { LibraryCell, LibraryCellLayer } from '../src/LibraryCell';
import { useReduceMotion } from '../src/useReduceMotion';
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
  cancelArchive, cancelImport, descendantAccessibilityLabel, pickImportFiles, pickImportPhotos,
  releaseImportSources,
} from '../src/rootFiles';
import type { ScannedEntry } from '../src/scanPlan';
import type { ZipSelection } from '../src/zipSelection';
import type { LibraryMatch } from '../src/searchLibrary';
import { isReservedTrashPath } from '../src/trashPaths';
import { currentDirectoryName } from '../src/directoryNavigation';
import { useDirectorySwipes } from '../src/useDirectorySwipes';
import { FolderOptimizationModal } from '../src/FolderOptimizationModal';
import { BackgroundScanBadge } from '../src/BackgroundScanBadge';
import { folderScan } from '../src/optimizeSelectedDirectory';
import { partialEntryKey } from '../src/partialDirectoryAccess';

export default function Library() {
  const focused = useIsFocused();
  const { cancel: cancelContextOverlay } = useLibraryContextOverlay();
  useFocusEffect(useCallback(() => () => cancelContextOverlay(), [cancelContextOverlay]));
  const db = useSQLiteContext();
  const entryActionServices = useMemo(() => createLibraryEntryActionServices(db), [db]);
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
    clearScrollPositions, queueScrollPosition, restoreScrollPosition, restoreVersion,
  } = useLibraryListScroll<ScannedEntry | LibraryMatch>();
  const [notice, setNotice] = useState('');
  const [moving, setMoving] = useState<readonly MoveSelection[] | null>(null);
  const [selected, setSelected] = useState<readonly ZipSelection[] | null>(null);
  const selectedPaths = useMemo(() => new Set(selected?.map(selectionPath)), [selected]);
  const inFlight = useRef(false);
  const {
    path, listing, loading, indexed, partialAccess, recoveryPending, cachedListing,
    optimization, optimizationCancellable, selectionFailed, load, cancelOptimization, retryDirectory,
    setListing, setIndexed, setPartialAccess, setRecoveryPending, setLoading, rememberMedia, handleDirectorySwipe, resetNavigationHistory,
  } = useLibraryNavigation({
    db, router, params, focused, text, inFlightRef: inFlight, setNotice, beginDisplayMeasurement,
    clearScrollPositions, queueScrollPosition, isScrollLocked,
    resetImports: () => { setRetryImport([]); setKeepSource([]); releaseImportSources(); },
    startSelection: () => setSelected(null),
    clearResults: () => { setQuery(''); setGlobalMatches(null); setShowDescendants(false); },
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

  const { query, setQuery, searchOpen, setSearchOpen, globalMatches, setGlobalMatches, searching, search,
    filter, setFilter, order, setOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files, searchRoot } = useLibraryResults({
      db, path, listing, indexed, moving, selected, inFlight, text, setNotice,
    });
  const currentColumns = moving ? 1 : columns;
  const partialListing = listing.status === 'complete' && listing.partial;
  useEffect(() => {
    traceLibraryEvent('listState', { count: files.length, columns: currentColumns, loading,
      visible: focused, partial: partialListing, active: contextMenuOpen, selected: !!selected });
  }, [files.length, currentColumns, loading, focused, partialListing, contextMenuOpen, selected]);
  const { importFiles, requestSourceDeletion, requestZip, requestExtract, requestTrash,
    restoreHere, loadMoreMissing, runChange, toggleSelection: toggleSelectionAction, requestFolder, requestRename,
    trashConfirmationEntries, permanentDelete, deletePreferenceReady, deletePreferenceSaving,
    updatePermanentDelete, cancelTrashConfirmation, confirmTrashConfirmation,
    importJob, importProgress, zipProgress, archiveJob, missingNames, moreMissing,
    retryImport, setRetryImport, keepSource, setKeepSource } = useLibraryFileActions({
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
  }, [params.rootChanged, params.optimizationIncomplete, load, router, loading, searching, text.folderPartial, resetNavigationHistory]);

  const directorySwipes = useDirectorySwipes(
    !contextMenuOpen && !loading && listing.status === 'complete' && !moving && !selected && !searchOpen && !searching
      && !globalMatches && !expanding && !sortAnchor && !gridAnchor && !restoringTrash.length,
    handleDirectorySwipe,
  );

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
    <View style={[styles.page, { backgroundColor: colors.background }]}
      onStartShouldSetResponderCapture={() => {
        traceLibraryEvent('pressIn', { selected: !!selected, active: true, ready: true });
        return false;
      }}>
      <FolderOptimizationModal progress={optimization} title={text.optimizingFolder} checking={text.checkingFolder}
        cancelLabel={text.cancel} onCancel={optimizationCancellable ? cancelOptimization : undefined} />
      <View style={styles.header}>
        <Text accessibilityRole="header" testID="screen.library" style={[ui.heading, moving ? styles.movingTitle : styles.brand, { color: colors.text }]}>
          {moving ? text.move : 'tidyin'}
        </Text>
        {!moving && <BackgroundScanBadge label={text.backgroundOrganizing} />}
        {!moving && <View style={{ flex: 1 }} />}
        <IconButton symbol="magnifyingglass" label={text.search} selected={searchOpen} onPress={traceLibraryButton('buttonSearch', () => {
          if (searchOpen) { search.current?.abort(); setQuery(''); setGlobalMatches(null); }
          setSearchOpen(!searchOpen);
        })} />
        {!moving && <IconButton symbol="plus" label={text.add} onPress={traceLibraryButton('buttonAdd', addMenu)} disabled={loading} />}
        {moving && <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => setMoving(null))} />}
      </View>
      {!moving && listing.status !== 'complete' && <Button title={text.chooseFolder} disabled={loading} onPress={traceLibraryButton('buttonChooseFolder', () => { void load([], true); })} />}
      {!loading && listing.status !== 'complete' && listing.status !== 'unselected' &&
        <Button title={text.retry} testID="library.retry" onPress={traceLibraryButton('buttonRetry', () => {
          retryDirectory();
        })} />}
      {!loading && listing.status !== 'complete' && path.length > 0 && <Pressable accessibilityRole="button"
        accessibilityLabel={text.parentFolder} testID="library.back" onPress={traceLibraryButton('buttonBack', () => { void load(path.slice(0, -1)); })}
        style={styles.folderBack}>
        <SymbolView name="chevron.left" size={19} tintColor={colors.primary} />
      </Pressable>}
      {selectionFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderAccess}</Text>}
      {!!notice && <Text accessibilityRole="alert" testID="library.notice" style={{ color: colors.text }}>{notice}</Text>}
      {cachedListing && !loading && listing.status === 'complete' && !listing.partial && <Pressable accessibilityRole="button" onPress={traceLibraryButton('buttonReload', () => { void load(path, false, true); })}>
        <Text style={{ color: colors.text }}>{text.cachedFolder} · {text.retry}</Text>
      </Pressable>}
      {missingNames.length > 0 && <View>
        <ScrollView style={styles.missingNames}>
          <Text selectable style={{ color: colors.text }}>{missingNames.join('\n')}</Text>
        </ScrollView>
        {moreMissing && <Button title={text.more} onPress={traceLibraryButton('buttonMore', loadMoreMissing)} />}
      </View>}
      {importProgress && <View>
        <Text style={{ color: colors.text }}>{text.importProgress(importProgress.file, importProgress.count, importProgress.percent)}</Text>
        <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => { importJob.current?.abort(); cancelImport(); })} />
      </View>}
      {zipProgress && <View>
        <Text style={{ color: colors.text }}>
          {(zipProgress.mode === 'compress' ? text.compressProgress : text.extractProgress)(zipProgress.percent)}
        </Text>
        <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => { archiveJob.current?.abort(); cancelArchive(); })} />
      </View>}
      {!notice && recoveryPending && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.renamePending}</Text>}
      {loading ? <ActivityIndicator /> : listing.status === 'complete' ? (
        <>
          <View style={[styles.breadcrumb, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {path.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel={text.parentFolder}
              testID="library.back" disabled={loading} onPress={traceLibraryButton('buttonBack', () => load(path.slice(0, -1)))}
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
          {listing.partial && <View>
            <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderPartial}</Text>
            <Button title={text.retry} disabled={loading} onPress={traceLibraryButton('buttonRetry', () => load(path, false, true))} />
          </View>}
          {restoringTrash.length > 0 && <View style={styles.fileRow}>
            <Button title={text.restoreHere} disabled={!indexed || !!globalMatches || !!moving} onPress={traceLibraryButton('buttonRestore', restoreHere)} />
            <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => router.setParams({ restoreTrash: undefined }))} />
          </View>}
          <View style={[styles.fileRow, styles.toolbar]}>
            {(indexed || (partialAccess?.listing === listing && partialAccess.keys.size > 0)) && !globalMatches && !moving && <IconButton symbol={selected ? 'xmark' : 'checkmark.square'}
              label={selected ? text.cancel : text.select} selected={!!selected}
              onPress={traceLibraryButton('buttonSelect', () => { directoryBackgroundRefresh.cancel(); setSelected(selected ? null : []); })} />}
            <View style={styles.toolbarSpacer} />
            {path.length > 0 && !moving && !globalMatches && (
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
          {retryImport.length > 0 && <Button title={text.retryImport} onPress={traceLibraryButton('buttonImport', () => { void importFiles(async () => retryImport, true); })} />}
          {keepSource.length > 0 && <Button title={text.removeOriginal} onPress={traceLibraryButton('buttonRemoveOriginal', requestSourceDeletion)} />}
          {moving && indexed && <Button title={text.createFolder} onPress={traceLibraryButton('buttonCreateFolder', requestFolder)} />}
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
            searching ? <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => search.current?.abort())} />
              : <Button title={text.searchAll} disabled={!query.trim()} onPress={traceLibraryButton('buttonSearchAll', searchRoot)} />
          )}
          {(searching || expanding) && <ActivityIndicator />}
          {currentTree?.partial && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.searchPartial}</Text>}
          <GestureDetector gesture={directorySwipes}>
          <View ref={listViewportRef} collapsable={false} style={{ flex: 1, marginHorizontal: -12 }} onLayout={onListLayout}>
          <LibraryCellLayer.Provider value={previewIndex === null ? null : Math.floor(previewIndex / currentColumns)}>
          <GestureFlatList ref={listRef} simultaneousWith={directorySwipes} key={currentColumns} testID={`library.layout.${currentColumns}`} numColumns={currentColumns} data={files}
            CellRendererComponent={LibraryCell} extraData={{ previewIndex, visibleIndices }} scrollEnabled={!contextMenuOpen}
            initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5}
            viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
            refreshing={loading} onRefresh={() => { void load(path, false, true); }}
            scrollEventThrottle={16} onScrollBeginDrag={onListScrollBeginDrag} onScrollEndDrag={onListScrollEndDrag}
            onMomentumScrollBegin={onListMomentumScrollBegin} onMomentumScrollEnd={onListMomentumScrollEnd} onScroll={(event) => onListScroll(path, event)}
            keyExtractor={(item) => 'parentPath' in item ? [...item.parentPath, item.name].join('/') : item.name}
            renderItem={({ item, index }) => <LibraryEntry item={item} ctx={{
              entryActionServices, path, expand, moving, selected, selectedPaths, loading, listing, files, currentColumns, colors, dark, reduceMotion,
              width, windowHeight, listViewportRef, listGeometryRevision, pendingPresses, previewIndex: index, previewVisible: visibleIndices.has(index), previewActive: previewIndex === index, setPreviewLayer, setContextMenuOpen,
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
          {!moving && <View pointerEvents={selected ? 'auto' : 'none'}
            accessibilityElementsHidden={!selected} importantForAccessibility={selected ? 'auto' : 'no-hide-descendants'}
            style={[styles.selectionBar, { backgroundColor: colors.card, borderColor: colors.border }, !selected && { opacity: 0 }]}>
            <Text style={{ color: colors.text }}>{text.itemCount(selected?.length ?? 0)}</Text>
            <Button title={text.move} disabled={!selected?.length} onPress={traceLibraryButton('buttonMove', () => { setFilter('all'); setMoving(selected ?? []); })} />
            <Button title={text.compress} testID="library.compress" disabled={!selected?.length} onPress={traceLibraryButton('buttonCompress', () => requestZip())} />
            <Button title={text.moveToTrash} disabled={!selected?.length} onPress={traceLibraryButton('buttonTrash', () => requestTrash(selected ?? []))} />
          </View>}
          {moving && <Button title={text.moveHere} testID="library.move-here"
            disabled={loading || !!globalMatches || !indexed || listing.rootId !== moving[0]?.rootId || !buildMoveTargets(moving, path)}
            onPress={traceLibraryButton('buttonMoveHere', () => runChange(moving))} />}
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
