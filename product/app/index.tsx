import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import { ActivityIndicator, Button, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useLabels } from '../src/labels';
import { readDirectory, selectRoot, type DirectoryListing } from '../src/rootFiles';
import type { ScannedEntry } from '../src/scanPlan';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function normalized(text: string) {
  return text.normalize('NFKC').toLocaleLowerCase();
}

export default function Library() {
  const text = useLabels();
  const { colors } = useTheme();
  const [path, setPath] = useState<readonly string[]>([]);
  const [query, setQuery] = useState('');
  const [listing, setListing] = useState<DirectoryListing>({ status: 'unselected' });
  const [loading, setLoading] = useState(true);
  const [selectionFailed, setSelectionFailed] = useState(false);
  const inFlight = useRef(false);

  const load = useCallback(async (segments: readonly string[], selecting = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setSelectionFailed(false);
    try {
      if (selecting && !await selectRoot()) return;
      const next = await readDirectory(segments);
      setPath(segments);
      setQuery('');
      setListing(next);
    } catch {
      if (selecting) setSelectionFailed(true);
      else setListing({ status: 'incomplete' });
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    readDirectory([]).then(
      (next) => { if (active) setListing(next); },
      () => { if (active) setListing({ status: 'incomplete' }); },
    ).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const files = useMemo(() => {
    if (listing.status !== 'complete') return [];
    const term = normalized(query.trim());
    return listing.entries.filter(({ name }) => normalized(name).includes(term))
      .sort((a, b) => {
        const folders = Number(b.kind === 'folder') - Number(a.kind === 'folder');
        return folders || collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      });
  }, [listing, query]);

  function renderEntry({ item }: { item: ScannedEntry }) {
    const folder = item.kind === 'folder';
    const label = <Text numberOfLines={1} style={{ color: colors.text }}>{item.name}</Text>;
    const row = [styles.row, { borderBottomColor: colors.border }];
    return folder ? (
      <Pressable accessibilityRole="button" disabled={loading} style={row}
        onPress={() => { void load([...path, item.name]); }}>
        {label}
      </Pressable>
    ) : <View style={row}>{label}</View>;
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" testID="screen.library" style={[styles.title, { color: colors.text }]}>
        {text.library}
      </Text>
      <Button title={text.chooseFolder} disabled={loading} onPress={() => { void load([], true); }} />
      {path.length > 0 && (
        <Button title={text.parentFolder} disabled={loading} onPress={() => { void load(path.slice(0, -1)); }} />
      )}
      {selectionFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderAccess}</Text>}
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
});
