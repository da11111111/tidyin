import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { ActionSheetIOS, ActivityIndicator, Alert, Button, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { addIndexedDates, checkInterruptedMoves, createIndexedFolder, indexListing, moveIndexedFiles } from '../src/libraryIndex';
import { useLabels } from '../src/labels';
import { listVisible, type ListingOrder, type SortField } from '../src/libraryOrder';
import { favoriteIndexedEntry } from '../src/mediaIndex';
import { openLibraryMedia } from '../src/openLibraryMedia';
import { selectionPath, type MoveSelection } from '../src/moveSelection';
import { readDirectory, selectRoot, type DirectoryListing } from '../src/rootFiles';
import type { FileKind, ScannedEntry } from '../src/scanPlan';
import { searchLibrary, type LibraryMatch } from '../src/searchLibrary';

async function readAndIndex(db: SQLiteDatabase, path: readonly string[]) {
  let listing = await readDirectory(path);
  const recoveryPending = listing.status === 'complete'
    && !await checkInterruptedMoves(db, listing.rootId).catch(() => false);
  const indexed = listing.status === 'complete' && !recoveryPending
    && await indexListing(db, listing, path).catch(() => false);
  if (indexed && listing.status === 'complete') listing = await addIndexedDates(db, listing, path).catch(() => listing);
  return { listing, indexed, recoveryPending };
}

export default function Library() {
  const db = useSQLiteContext();
  const text = useLabels();
  const { colors } = useTheme();
  const [path, setPath] = useState<readonly string[]>([]);
  const [query, setQuery] = useState('');
  const [globalMatches, setGlobalMatches] = useState<LibraryMatch[] | null>(null);
  const [searching, setSearching] = useState(false);
  const search = useRef<AbortController | null>(null);
  const [filter, setFilter] = useState<FileKind | 'all'>('all');
  const [order, setOrder] = useState<ListingOrder>({ field: 'name', descending: false, foldersFirst: true });
  const [listing, setListing] = useState<DirectoryListing>({ status: 'unselected' });
  const [loading, setLoading] = useState(true);
  const [selectionFailed, setSelectionFailed] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [moving, setMoving] = useState<readonly MoveSelection[] | null>(null);
  const [selected, setSelected] = useState<readonly MoveSelection[] | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async (segments: readonly string[], selecting = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setSelectionFailed(false);
    setNotice('');
    try {
      if (selecting && !await selectRoot()) return;
      if (selecting) setSelected(null);
      const next = await readAndIndex(db, segments);
      setPath(segments);
      setQuery('');
      setGlobalMatches(null);
      setListing(next.listing);
      setIndexed(next.indexed);
      setRecoveryPending(next.recoveryPending);
    } catch {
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

  const files = useMemo(() => listing.status === 'complete'
    ? listVisible<ScannedEntry | LibraryMatch>(globalMatches ?? listing.entries, query, order,
      moving && globalMatches ? 'folder' : filter)
    : [], [listing, query, order, filter, globalMatches, moving]);

  function searchRoot() {
    if (inFlight.current || (!moving && selected) || listing.status !== 'complete' || !query.trim()) return;
    inFlight.current = true;
    const controller = new AbortController();
    search.current = controller;
    setSearching(true);
    setNotice('');
    setGlobalMatches(null);
    void searchLibrary(readDirectory, listing.rootId, query, controller.signal)
      .then(({ matches, partial }) => {
        if (!controller.signal.aborted) {
          setGlobalMatches(matches);
          if (partial) setNotice(text.searchPartial);
        }
      })
      .catch(() => { setNotice(text.folderUnavailable); })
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

  function selection(item: ScannedEntry): MoveSelection | null {
    if (listing.status !== 'complete' || !indexed || globalMatches || !item.stableIdentity) return null;
    return { rootId: listing.rootId, path, name: item.name, expectedIdentity: item.stableIdentity };
  }

  function runOperation(perform: () => Promise<'committed' | 'blocked' | 'pending'>) {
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
      } catch {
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
      const result = await moveIndexedFiles(db, entries, path, nextName);
      if (result.pending) return 'pending';
      if (!result.committed) return 'blocked';
      if (result.blocked) setNotice(text.skippedMove + ' ' + result.blocked);
      return 'committed';
    });
  }

  function toggleSelection(item: ScannedEntry) {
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

  function requestRename(item: ScannedEntry) {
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
    const name = 'parentPath' in item ? [...parent, item.name].join(' / ') : item.name;
    const label = <Text numberOfLines={1} testID={`library.item.${item.name}`} style={{ color: colors.text }}>{name}</Text>;
    const row = [styles.row, { borderBottomColor: colors.border }];
    const marked = selected?.some((entry) => selectionPath(entry) === [...path, item.name].join('/'));
    const canFavorite = item.kind === 'folder' || item.kind === 'photo' || item.kind === 'video';
    const mediaKind = item.kind === 'photo' || item.kind === 'video' ? item.kind : null;
    const entry = mediaKind && !selected && !moving ? (
      <Pressable accessibilityRole="button" disabled={loading} style={styles.fileName} onPress={() => {
        if (listing.status !== 'complete' || inFlight.current) return;
        const rootId = listing.rootId;
        inFlight.current = true;
        setLoading(true);
        setNotice('');
        void openLibraryMedia(db, {
          rootId, path: [...parent, item.name].join('/'), identity: item.stableIdentity,
          kind: mediaKind, dismissTitle: text.closeViewer,
        }).then((opened) => {
          if (!opened) setNotice(text.mediaUnavailable);
        }).catch(() => setNotice(text.mediaUnavailable)).finally(() => {
          inFlight.current = false;
          setLoading(false);
        });
      }}>{label}</Pressable>
    ) : folder || 'parentPath' in item ? (
      <Pressable accessibilityRole="button" testID={`library.folder.${item.name}`} disabled={loading} style={styles.fileName}
        onPress={() => { void load(folder ? [...parent, item.name] : parent); }}>
        {label}
      </Pressable>
    ) : <View style={styles.fileName}>{label}</View>;
    return (
      <View style={[row, styles.fileRow]}>
        {entry}
        {indexed && !globalMatches && selected && !moving && !!item.stableIdentity && (
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!marked }}
            onPress={() => toggleSelection(item)} style={styles.selectBox}>
            <Text style={{ color: colors.text }}>{marked ? '✓' : text.selectItem}</Text>
          </Pressable>
        )}
        {indexed && !globalMatches && !selected && !moving && !!item.stableIdentity && (
          <>
            <Button title={text.rename} testID={`library.rename.${item.name}`} disabled={loading} onPress={() => requestRename(item)} />
            <Button title={text.move} testID={`library.move.${item.name}`} disabled={loading} onPress={() => {
              setFilter('all');
              const source = selection(item);
              if (source) setMoving([source]);
            }} />
            {canFavorite && <Button title="☆" accessibilityLabel={text.addFavorite}
              disabled={loading} onPress={() => {
                const target = selection(item);
                if (!target) return;
                void favoriteIndexedEntry(db, target.rootId, selectionPath(target), target.expectedIdentity, Date.now())
                  .then((saved) => setNotice(saved ? text.favoriteAdded : text.renameBlocked))
                  .catch(() => setNotice(text.saveError));
              }} />}
          </>
        )}
      </View>
    );
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" testID="screen.library" style={[styles.title, { color: colors.text }]}>
        {text.library}
      </Text>
      {moving ? (
        <View style={styles.fileRow}>
          <Button title={text.moveHere} testID="library.move-here"
            disabled={loading || !!globalMatches || !indexed || listing.status !== 'complete' || listing.rootId !== moving[0]?.rootId}
            onPress={() => runChange(moving)} />
          <Button title={text.cancel} disabled={loading} onPress={() => setMoving(null)} />
        </View>
      ) : <Button title={text.chooseFolder} disabled={loading} onPress={() => { void load([], true); }} />}
      {path.length > 0 && (
        <Button title={text.parentFolder} disabled={loading} onPress={() => { void load(path.slice(0, -1)); }} />
      )}
      {selectionFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderAccess}</Text>}
      {!!notice && <Text accessibilityRole="alert" testID="library.notice" style={{ color: colors.text }}>{notice}</Text>}
      {!notice && recoveryPending && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.renamePending}</Text>}
      {loading ? <ActivityIndicator /> : listing.status === 'complete' ? (
        <>
          <Text numberOfLines={1} style={{ color: colors.text }}>{[listing.label, ...path].join(' / ')}</Text>
          <View style={styles.fileRow}>
            <Button title={text.refreshFolder} onPress={() => { void load(path); }} />
            <Button title={text.sort} onPress={chooseSort} />
            <Button title={text.filter} onPress={chooseFilter} />
          </View>
          {indexed && !globalMatches && <Button title={text.createFolder} onPress={requestFolder} />}
          {indexed && !globalMatches && !moving && (
            <View style={styles.fileRow}>
              <Button title={selected ? text.cancel : text.select} onPress={() => setSelected(selected ? null : [])} />
              {selected && <Button title={text.move + ' (' + selected.length + ')'} disabled={!selected.length}
                onPress={() => {
                  setFilter('all');
                  setMoving(selected);
                }} />}
            </View>
          )}
          <TextInput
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
          />
          {(moving || !selected) && (
            searching ? <Button title={text.cancel} onPress={() => search.current?.abort()} />
              : <Button title={text.searchAll} disabled={!query.trim()} onPress={searchRoot} />
          )}
          {searching && <ActivityIndicator />}
          <FlatList data={files}
            keyExtractor={(item) => 'parentPath' in item ? [...item.parentPath, item.name].join('/') : item.name}
            renderItem={renderEntry}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={{ color: colors.text }}>{text.emptyFolder}</Text>} />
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
  page: { flex: 1, gap: 10, padding: 20 },
  title: { fontSize: 24, fontWeight: '600' },
  search: { borderWidth: 1, borderRadius: 8, minHeight: 44, paddingHorizontal: 12 },
  row: { minHeight: 48, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  fileRow: { flexDirection: 'row', alignItems: 'center' },
  fileName: { flex: 1 },
  selectBox: { minHeight: 44, minWidth: 56, justifyContent: 'center', alignItems: 'center' },
});
