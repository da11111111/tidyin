import { showsDescendantToggle } from '../src/descendantToggle';
import { directoryBackgroundRefresh } from '../src/directoryBackgroundRefresh';
import { useLibraryResults } from '../src/useLibraryResults';
import { usePreviewPrefetch } from '../src/LibraryPreview';
import { useLibraryFileActions } from '../src/useLibraryFileActions';
import { beginLibraryInterval, traceLibraryButton, traceLibraryEvent } from '../src/libraryInteractionTrace';
import { takePartialSelection } from '../src/selectionListing';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter, useNavigation } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { FlatList as GestureFlatList, GestureDetector, RefreshControl } from 'react-native-gesture-handler';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { Animated, ActivityIndicator, Button, Pressable, Text, useWindowDimensions, View, type HostInstance } from 'react-native';

import { LibraryEntry } from '../src/LibraryEntry';
import { createLibraryEntryActionServices } from '../src/libraryEntryActionServices';
import { useLibraryContextOverlay } from '../src/LibraryContextOverlay';
import { useLibraryListScroll } from '../src/useLibraryListScroll';
import { useHideOnScroll } from '../src/useHideOnScroll';
import { partialAccessFor, useLibraryNavigation } from '../src/useLibraryNavigation';
import { useHighlightedEntry } from '../src/useHighlightedEntry';
import { useReduceMotion } from '../src/useReduceMotion';
import { FolderStack } from '../src/FolderStack';
import { DelayedSpinner } from '../src/DelayedSpinner';
import { type ScreenMotion } from '../src/DirectoryTitle';
import { LibrarySortPopover } from '../src/LibrarySortPopover';
import { LibraryGridPopover } from '../src/LibraryGridPopover';
import type { PopoverAnchor } from '../src/AnchoredPopover';
import { libraryStyles as styles } from '../src/libraryStyles';
import { useLabels } from '../src/labels';
import { ui } from '../src/ui';
import { StartButton } from '../src/StartButton';
import { DeleteConfirmationModal } from '../src/DeleteConfirmationModal';
import { LibraryBreadcrumb } from '../src/LibraryBreadcrumb';
import { LibraryHeader } from '../src/LibraryHeader';
import { LibraryMoveSheet } from '../src/LibraryMoveSheet';
import { LibraryToolbar } from '../src/LibraryToolbar';
import { useDisplayMeasurement, useListMeasured } from '../src/useDisplayMeasurement';
import { useLibraryGrid } from '../src/useLibraryGrid';
import { useLibraryStatus } from '../src/useLibraryStatus';
import { createReflow, useLeaving } from '../src/reflow';
import { nothingPending } from '../src/fileActionContext';
import { isInUse } from '../src/hideEntries';
import { useLanguage } from '../src/language';
import { selectionPath, type MoveSelection } from '../src/moveSelection';
import { pickImportFiles, pickImportPhotos, isReadOnlyShare, smbLastFailure, canSaveToPhotos, saveToPhotos } from '../src/rootFiles';
import { saveItemsToPhotos } from '../src/photoSaving';
import { reportException } from '../src/diagnostics.ts';
import type { ScannedEntry } from '../src/scanPlan';
import type { ZipSelection } from '../src/zipSelection';
import type { LibraryMatch } from '../src/searchLibrary';
import { isReservedTrashPath } from '../src/trashPaths';
import { useDirectorySwipes } from '../src/useDirectorySwipes';
import { FolderOptimizationModal } from '../src/FolderOptimizationModal';
import { useStatusCard } from '../src/StatusCard';
import { useNotices } from '../src/useNotices';
import { SelectionBar } from '../src/SelectionBar';
import { smbFailureText } from '../src/smbText';
import { AddMenuPanel, type AddAction } from '../src/AddMenuPanel';
import { partialEntryKey } from '../src/partialDirectoryAccess';
import { EmptyState } from '../src/EmptyState';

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
  const [sortAnchor, setSortAnchor] = useState<PopoverAnchor | null>(null);
  const sortButton = useRef<HostInstance>(null);
  const measurements = useDisplayMeasurement();
  const { measurementVersion, beginDisplayMeasurement, thumbnailDisplayed } = measurements;
  const {
    listRef, listViewportRef, listGeometryRevision, pendingPresses, contextMenuOpen, setContextMenuOpen, isScrollLocked,
    visibleIndices, viewabilityConfig, onViewableItemsChanged,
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
    setListing, setIndexed, setPartialAccess, setRecoveryPending, setLoading, rememberMedia, handleDirectorySwipe, goBack, changedFolders, isShown, rememberVisit, opening, canReturn, returnsElsewhere, resetNavigationHistory,
  } = useLibraryNavigation({
    db, router, params, focused, text, inFlightRef: inFlight, setNotice, beginDisplayMeasurement,
    clearScrollPositions, queueScrollPosition, isScrollLocked,
    resetImports: () => resetTask(),
    startSelection: () => setSelected(null),
    clearResults: () => { setQuery(''); setShowDescendants(false); },
  });
  const { columns, gridAnchor, setGridAnchor, gridButton, chooseGrid, saveGrid } =
    useLibraryGrid({ db, text, path, setNotice, beginDisplayMeasurement });
  useListMeasured(measurements, path, columns, loading, listing.status);
  useEffect(() => {
    if (!loading) return restoreScrollPosition();
  }, [loading, path, restoreScrollPosition, restoreVersion]);

  const [pendingChanges, setPendingChanges] = useState(nothingPending);
  const [reflow] = useState(createReflow);
  const leave = useLeaving(pendingChanges.leaving, reduceMotion, reflow);
  const { query, setQuery, searchOpen, setSearchOpen, 
    filter, setFilter, chooseFilter, order, chooseOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files, searchingBelow, searchPartial } = useLibraryResults({
      db, path, listing, indexed, leavingPaths: leave.hidden, renaming: pendingChanges.renaming,
    });
  usePreviewPrefetch(listing.status === 'complete' ? listing.rootId : '', path, files, focused && !loading);
  const currentColumns = columns;
  // Held while selecting, where its button ends the selection.
  const folderRow = useHideOnScroll(JSON.stringify([path, currentColumns, filter, searchOpen, query]), !!selected);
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
      succeed: notices.succeed,
      onRefreshed: (result, shown) => { setPartialAccess(partialAccessFor(result)); rememberVisit(shown, result); },
      setPendingChanges, changedFolders, isShown,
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

  /** Offered while everything selected is a photo or a video. */
  const selectedMedia = (selected ?? []).flatMap((entry) => entry.kind === 'photo' || entry.kind === 'video'
    ? [{ path: selectionPath(entry), identity: null, kind: entry.kind, rootId: entry.rootId }] : []);
  const canSaveSelected = canSaveToPhotos() && selectedMedia.length === (selected?.length ?? 0);

  function saveSelected() {
    const rootId = selectedMedia[0]?.rootId;
    if (!rootId) return;
    setSelected(null);
    setNotice(text.photoSaving);
    void saveItemsToPhotos(selectedMedia, (item) => saveToPhotos(rootId, item), text)
      .then((message) => { if (message) setNotice(message); })
      .catch((error) => { reportException('photoSave', 'selection', error); setNotice(text.photoSaveFailed); });
  }

  function selection(item: ScannedEntry | LibraryMatch): ZipSelection | null {
    if (listing.status !== 'complete' || expanding || !item.stableIdentity) return null;
    if (!indexed && !(listing.partial && partialAccess?.listing === listing && partialAccess.keys.has(partialEntryKey(item)))) return null;
    const parent = 'parentPath' in item ? item.parentPath : path;
    if (isReservedTrashPath([...parent, item.name]) || isInUse(pendingChanges, [...parent, item.name])) return null;
    if (expand && !currentTree?.editable.has(parent.join('/'))) return null;
    return { rootId: listing.rootId, path: parent, name: item.name, expectedIdentity: item.stableIdentity, kind: item.kind };
  }

  const renderEntry = (item: ScannedEntry | LibraryMatch, index: number) => <LibraryEntry item={item} ctx={{
              highlighted: item === highlighted,
              entryActionServices, reflow, fading: leave.fading, renaming: pendingChanges.renaming, path, expand, selected, selectedPaths, loading, listing, files, currentColumns, colors, dark, reduceMotion,
              width, windowHeight, listViewportRef, listGeometryRevision, pendingPresses, previewIndex: index, previewVisible: visibleIndices.has(index), setContextMenuOpen,
              text, selection, readOnly, setFilter, setMoving, setNotice,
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
  const settleSwipe = useCallback(() => setSwipedFrom(null), [setSwipedFrom]);
  const status = useStatusCard(useLibraryStatus({ text, listing, recoveryPending, path, load, task, notices }), text, true);
  if (addOpen && (loading || !focused)) setAddOpen(false);
  const pickAdd = (run: () => void) => () => { setAddOpen(false); run(); };
  // A share is changed only where the server says this account may write.
  const readOnly = listing.status === 'complete' && isReadOnlyShare(listing.rootId);
  const sharedFailure = listing.status === 'complete' || listing.status === 'unselected' ? null : smbLastFailure();
  const addActions: AddAction[] = indexed && !expanding && !readOnly ? [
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
      <LibraryHeader status={status} text={text} searchOpen={searchOpen} setSearchOpen={setSearchOpen} query={query}
        setQuery={setQuery} setNotice={setNotice} addOpen={addOpen} setAddOpen={setAddOpen} loading={loading} reduceMotion={reduceMotion} />
      {listing.status !== 'complete' && listing.status !== 'unselected' && !loading && <Button title={text.chooseFolder} onPress={traceLibraryButton('buttonChooseFolder', () => { void load([], true); })} />}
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
          {restoringTrash.length > 0 && <View style={styles.fileRow}>
            <Button title={text.restoreHere} disabled={!indexed} onPress={traceLibraryButton('buttonRestore', restoreHere)} />
            <Button title={text.cancel} onPress={traceLibraryButton('buttonCancel', () => router.setParams({ restoreTrash: undefined }))} />
          </View>}
          <LibrarySortPopover anchor={sortAnchor} reduceMotion={reduceMotion} text={text} order={order} setOrder={chooseOrder}
            filter={filter} setFilter={chooseFilter} onClose={() => setSortAnchor(null)} />
          <LibraryGridPopover anchor={gridAnchor} reduceMotion={reduceMotion} text={text} columns={columns}
            onSelect={saveGrid} onClose={() => setGridAnchor(null)} />
          {searchOpen && !!query.trim() && !expanding && !searchingBelow && <Text style={[ui.muted, { color: colors.text }]}>{text.itemCount(files.length)}</Text>}
          {(expanding || searchingBelow) && <ActivityIndicator />}
          {(currentTree?.partial || searchPartial) && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.searchPartial}</Text>}
          {/* A column change builds a new list; rebuild its gesture wrapper with it, as on first display. */}
          <GestureDetector key={currentColumns} gesture={directorySwipes}>
          <View ref={listViewportRef} collapsable={false} style={{ flex: 1, marginHorizontal: -12 }} onLayout={onListLayout}>
          <FolderStack root={listing.status === 'complete' ? listing.rootId : ''} path={path} background={colors.background}
            nativeBack={nativeBack && swipesAllowed} onBack={goBack} onMotion={setScreenMotion} onSwiped={setSwipedFrom} onLeaving={setLeaving} render={() => <>
          <GestureFlatList ref={(list) => { listRef.current = list; }} simultaneousWith={directorySwipes} key={currentColumns} testID={`library.layout.${currentColumns}`} numColumns={currentColumns} data={files}
            extraData={{ visibleIndices, highlighted }} scrollEnabled={!contextMenuOpen}
            onScrollToIndexFailed={onScrollToIndexFailed}
            initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5}
            viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
            refreshControl={<RefreshControl refreshing={pulled} tintColor={colors.text} progressViewOffset={folderRow.height}
              onRefresh={() => { setPulled(true); void load(path, false, true).finally(() => setPulled(false)); }} />}
            scrollEventThrottle={16} onScrollBeginDrag={() => { folderRow.onDrag(); onListScrollBeginDrag(); }} onScrollEndDrag={(event) => { settleScrollPosition(path, event); onListScrollEndDrag(); }}
            onMomentumScrollBegin={onListMomentumScrollBegin} onMomentumScrollEnd={(event) => { settleScrollPosition(path, event); onListMomentumScrollEnd(); }} onScroll={(event) => { folderRow.onScroll(event); onListScroll(path, event); }}
            keyExtractor={(item) => 'parentPath' in item ? [...item.parentPath, item.name].join('/') : item.name}
            renderItem={({ item, index }) => renderEntry(item, index)}
            keyboardShouldPersistTaps="handled"
            // Keep the last row reachable above the floating selection bar.
            contentContainerStyle={[{ paddingTop: folderRow.height }, selected && { paddingBottom: 80 }]}
            scrollIndicatorInsets={{ top: folderRow.height }}
            ListEmptyComponent={expanding || listing.partial ? undefined : opening ? <DelayedSpinner /> : <EmptyState symbol="folder" label={text.emptyFolder} />} />
            </>} />
          {/* Over the top of the list, so the entries keep pace with the finger while it leaves. */}
          <View pointerEvents="box-none" style={styles.folderRowClip}>
          <Animated.View onLayout={folderRow.onLayout} style={[styles.folderRowOver,
            { backgroundColor: colors.background, transform: [{ translateY: folderRow.translateY }] }]}>
            <View style={styles.folderRow}>
              <LibraryBreadcrumb text={text} path={path} listing={listing} loading={loading} canReturn={canReturn}
                screenMotion={screenMotion} swipedFrom={swipedFrom} settleSwipe={settleSwipe}
                back={() => { setSearchOpen(false); setQuery(''); goBack(); }} />
              <LibraryToolbar text={text} language={language}
                selectable={!readOnly && (indexed || (partialAccess?.listing === listing && partialAccess.keys.size > 0))} selected={!!selected}
                toggleSelecting={() => { directoryBackgroundRefresh.cancel(); setSelected(selected ? null : []); }}
                descendantsOffered={showsDescendantToggle(listing, path.length, returning, showDescendants)} showDescendants={showDescendants}
                toggleDescendants={() => { setExpanded(null); setShowDescendants(!showDescendants); }}
                sortButton={sortButton} gridButton={gridButton} chooseSort={chooseSort} chooseGrid={chooseGrid}
                reduceMotion={reduceMotion} />
            </View>
          </Animated.View>
          </View>
          <SelectionBar open={!!selected} count={selected?.length ?? 0} countLabel={text.itemCount} reduceMotion={reduceMotion} actions={[
            { symbol: 'folder', label: text.move, onPress: traceLibraryButton('buttonMove', () => setMoving(selected)) },
            ...(canSaveSelected ? [{ symbol: 'square.and.arrow.down' as const, label: text.saveToPhotos, onPress: saveSelected }] : []),
            { symbol: 'doc.zipper', label: text.compress, testID: 'library.compress', onPress: traceLibraryButton('buttonCompress', () => requestZip()) },
            { symbol: 'trash', label: text.moveToTrash, destructive: true, onPress: traceLibraryButton('buttonTrash', () => requestTrash(selected ?? [])) },
          ]} />
          </View>
          </GestureDetector>
          {!!moving?.length && <LibraryMoveSheet db={db} moving={moving} path={path} text={text} setMoving={setMoving}
            inUse={(folder) => isInUse(pendingChanges, folder)} runChange={runChange} />}
        </>
      ) : listing.status === 'unselected' ? (
        // Nothing chosen yet: the folder screen offers both this device and a shared folder.
        <View style={styles.firstFolder}>
          <StartButton reduceMotion={reduceMotion}
            onPress={traceLibraryButton('buttonChooseFolder', () => router.push('/folders'))} />
        </View>
      ) : (
        <Text style={{ color: colors.text }}>
          {sharedFailure ? smbFailureText(sharedFailure, text)
            : listing.status === 'needs_access' ? text.folderAccess
              : listing.status === 'missing' ? text.folderMissing : text.folderUnavailable}
        </Text>
      )}
      {status.panel}
      <AddMenuPanel open={addOpen} top={status.headerBottom} actions={addActions} emptyText={readOnly ? text.smbReadOnly : text.addUnavailable}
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
