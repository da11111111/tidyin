import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { ActivityIndicator, Alert, Button, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { checkInterruptedMoves, indexListing, moveIndexedFile } from '../src/libraryIndex';
import { useLabels } from '../src/labels';
import { readDirectory, selectRoot, type DirectoryListing } from '../src/rootFiles';
import type { ScannedEntry } from '../src/scanPlan';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function normalized(text: string) {
  return text.normalize('NFKC').toLocaleLowerCase();
}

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

  const files = useMemo(() => {
    if (listing.status !== 'complete') return [];
    const term = normalized(query.trim());
    return listing.entries.filter(({ name }) => normalized(name).includes(term))
      .sort((a, b) => {
        const folders = Number(b.kind === 'folder') - Number(a.kind === 'folder');
        return folders || collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      });
  }, [listing, query]);

  function selection(item: ScannedEntry): MoveSelection | null {
    if (listing.status !== 'complete' || !indexed || !item.stableIdentity) return null;
    return { rootId: listing.rootId, path, name: item.name, expectedIdentity: item.stableIdentity };
  }

  function runChange(source: MoveSelection, nextName: string) {
    if (!nextName || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setNotice('');
    void (async () => {
      try {
        const result = await moveIndexedFile(db, { ...source, destinationPath: path, nextName });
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
    return folder ? (
      <Pressable accessibilityRole="button" disabled={loading} style={row}
        onPress={() => { void load([...path, item.name]); }}>
        {label}
      </Pressable>
    ) : (
      <View style={[row, styles.fileRow]}>
        <View style={styles.fileName}>{label}</View>
        {indexed && !moving && !!item.stableIdentity && (
          <>
            <Button title={text.rename} disabled={loading} onPress={() => requestRename(item)} />
            <Button title={text.move} disabled={loading} onPress={() => setMoving(selection(item))} />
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
          <Button title={text.refreshFolder} onPress={() => { void load(path); }} />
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
