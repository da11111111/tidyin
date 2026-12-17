import { useLibraryResults } from '../src/useLibraryResults';
import { useLibraryFileActions } from '../src/useLibraryFileActions';
import { reportException } from '../src/diagnostics.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { ActionSheetIOS, ActivityIndicator, Button, FlatList, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { renderLibraryEntry } from '../src/LibraryEntry';
import { libraryStyles as styles } from '../src/libraryStyles';
import { readAndIndex } from '../src/libraryRefresh';
import { readSetting, saveSetting } from '../src/database';
import { useLabels } from '../src/labels';
import { IconButton, ui } from '../src/ui';
import { useLanguage } from '../src/language';
import type { SortField } from '../src/libraryOrder';
import { buildMoveTargets, type MoveSelection } from '../src/moveSelection';
import {
  cancelArchive, cancelImport, descendantAccessibilityLabel, pickImportFiles, pickImportPhotos,
  releaseImportSources, selectRoot,
  type DirectoryListing,
} from '../src/rootFiles';
import type { FileKind, ScannedEntry } from '../src/scanPlan';
import type { ZipSelection } from '../src/zipSelection';
import type { LibraryMatch } from '../src/searchLibrary';

const layoutChoices = [1, 2, 3, 4] as const;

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
  const [listing, setListing] = useState<DirectoryListing>({ status: 'unselected' });
  const [loading, setLoading] = useState(true);
  const [selectionFailed, setSelectionFailed] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [moving, setMoving] = useState<readonly MoveSelection[] | null>(null);
  const [selected, setSelected] = useState<readonly ZipSelection[] | null>(null);
  const inFlight = useRef(false);
  const { query, setQuery, searchOpen, setSearchOpen, globalMatches, setGlobalMatches, searching, search,
    setFilter, order, setOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files, searchRoot } = useLibraryResults({
      db, path, listing, indexed, moving, selected, inFlight, text, setNotice,
    });
  const currentColumns = moving ? 1 : columns;
  const { importFiles, requestSourceDeletion, requestZip, requestExtract, requestArchiveTrash, requestTrash,
    restoreHere, loadMoreMissing, runChange, toggleSelection, requestFolder, requestRename,
    importJob, importProgress, zipProgress, archiveJob, missingNames, moreMissing, archiveDisposition,
    retryImport, setRetryImport, keepSource, setKeepSource } = useLibraryFileActions({
      db, text, path, listing, indexed, restoringTrash, clearRestoringTrash: () => router.setParams({ restoreTrash: undefined }),
      inFlight, selected, selection, setSelected, setMoving, setListing, setIndexed, setRecoveryPending, setLoading, setNotice,
    });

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
  }, [db, setKeepSource, setRetryImport, setGlobalMatches, setQuery, setShowDescendants]);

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
            renderItem={({ item }) => renderLibraryEntry(item, {
              db, path, expand, moving, selected, loading, listing, files, currentColumns, colors, dark,
              width, text, coverRevision, selection, setFilter, setMoving, setNotice, setCoverRevision,
              requestRename, requestExtract, requestTrash, requestZip, toggleSelection, inFlight, setLoading, load,
            })}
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
