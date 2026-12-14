import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { ActionSheetIOS, ActivityIndicator, Alert, Button, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { checkInterruptedMoves, createIndexedFolder, indexListing, moveIndexedFile } from '../src/libraryIndex';
import { useLabels } from '../src/labels';
import { listVisible, type ListingOrder, type SortField } from '../src/libraryOrder';
import { readDirectory, selectRoot, type DirectoryListing } from '../src/rootFiles';
import type { FileKind, ScannedEntry } from '../src/scanPlan';

async function readAndIndex(db: SQLiteDatabase, path: readonly string[]) {
  const listing = await readDirectory(path);
  const recoveryPending = listing.status === 'complete'
    && !await checkInterruptedMoves(db, listing.rootId).catch(() => false);
  const indexed = listing.status === 'complete' && !recoveryPending
    && await indexListing(db, listing, path).catch(() => false);
  return { listing, indexed, recoveryPending };
}

type MoveSelection = {
  rootId: string;
  path: readonly string[];
  name: string;
  expectedIdentity: string;
};

export default function Library() {
  const db = useSQLiteContext();
  const text = useLabels();
  const { colors } = useTheme();
  const [path, setPath] = useState<readonly string[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FileKind | 'all'>('all');
  const [order, setOrder] = useState<ListingOrder>({ field: 'name', descending: false, foldersFirst: true });
  const [listing, setListing] = useState<DirectoryListing>({ status: 'unselected' });
  const [loading, setLoading] = useState(true);
  const [selectionFailed, setSelectionFailed] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [moving, setMoving] = useState<MoveSelection | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async (segments: readonly string[], selecting = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setSelectionFailed(false);
    setNotice('');
    try {
      if (selecting && !await selectRoot()) return;
      const next = await readAndIndex(db, segments);
      setPath(segments);
      setQuery('');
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
    ? listVisible(listing.entries, query, order, filter) : [], [listing, query, order, filter]);

  function chooseSort() {
    const fields: { field: SortField; title: string }[] = [
      { field: 'name', title: text.sortName }, { field: 'modifiedAt', title: text.sortModified },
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
    if (listing.status !== 'complete' || !indexed || !item.stableIdentity) return null;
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

  function runChange(source: MoveSelection, nextName: string) {
    if (!nextName) return;
    runOperation(() => moveIndexedFile(db, { ...source, destinationPath: path, nextName }));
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
      { text: text.rename, onPress: (value) => { if (value) runChange(source, value); } },
    ], 'plain-text', item.name);
  }

  function renderEntry({ item }: { item: ScannedEntry }) {
    const folder = item.kind === 'folder';
    const label = <Text numberOfLines={1} style={{ color: colors.text }}>{item.name}</Text>;
    const row = [styles.row, { borderBottomColor: colors.border }];
    const entry = folder ? (
      <Pressable accessibilityRole="button" disabled={loading} style={styles.fileName}
        onPress={() => { void load([...path, item.name]); }}>
        {label}
      </Pressable>
    ) : <View style={styles.fileName}>{label}</View>;
    return (
      <View style={[row, styles.fileRow]}>
        {entry}
        {indexed && !moving && !!item.stableIdentity && (
          <>
            <Button title={text.rename} disabled={loading} onPress={() => requestRename(item)} />
            <Button title={text.move} disabled={loading} onPress={() => {
              setFilter('all');
              setMoving(selection(item));
            }} />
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
          <Button title={text.moveHere}
            disabled={loading || !indexed || listing.status !== 'complete' || listing.rootId !== moving.rootId}
            onPress={() => runChange(moving, moving.name)} />
          <Button title={text.cancel} disabled={loading} onPress={() => setMoving(null)} />
        </View>
      ) : <Button title={text.chooseFolder} disabled={loading} onPress={() => { void load([], true); }} />}
      {path.length > 0 && (
        <Button title={text.parentFolder} disabled={loading} onPress={() => { void load(path.slice(0, -1)); }} />
      )}
      {selectionFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderAccess}</Text>}
      {!!notice && <Text accessibilityRole="alert" style={{ color: colors.text }}>{notice}</Text>}
      {!notice && recoveryPending && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.renamePending}</Text>}
      {loading ? <ActivityIndicator /> : listing.status === 'complete' ? (
        <>
          <Text numberOfLines={1} style={{ color: colors.text }}>{[listing.label, ...path].join(' / ')}</Text>
          <View style={styles.fileRow}>
            <Button title={text.refreshFolder} onPress={() => { void load(path); }} />
            <Button title={text.sort} onPress={chooseSort} />
            <Button title={text.filter} onPress={chooseFilter} />
          </View>
          {indexed && <Button title={text.createFolder} onPress={requestFolder} />}
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={text.findInFolder}
            placeholderTextColor={colors.text}
            accessibilityLabel={text.findInFolder}
            style={[styles.search, { color: colors.text, borderColor: colors.border }]}
          />
          <FlatList data={files} keyExtractor={(item) => item.name} renderItem={renderEntry}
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
});
