import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';

import { reportException } from './diagnostics';
import type { useLabels } from './labels';
import { buildMoveTargets, selectionPath, type MoveSelection } from './moveSelection';
import type { DirectoryListing } from './rootFiles';
import { useStatusCard } from './StatusCard';
import { combineStatus } from './statusSummary';
import { useNotices } from './useNotices';
import type { FolderMatch } from './searchFolders';

type Row = { path: readonly string[]; label: string; location?: string };

/** Picks the destination of a move. It opens at the folder on screen
 * and leaves the library behind it as it was. */
export function MoveSheet({ items, start, text, read, search, createFolder, onCancel, onMove }: {
  items: readonly MoveSelection[];
  start: readonly string[];
  text: ReturnType<typeof useLabels>;
  read: (path: readonly string[]) => Promise<DirectoryListing>;
  /** Folders anywhere below a place, from the saved index. */
  search: (under: readonly string[], name: string) => Promise<FolderMatch[]>;
  createFolder: (path: readonly string[], name: string) => Promise<boolean>;
  onCancel: () => void;
  onMove: (path: readonly string[]) => void;
}) {
  const { colors } = useTheme();
  // The sheet covers the library, so it has a card of its own.
  const notices = useNotices(text);
  const status = useStatusCard(combineStatus(undefined, notices.failures, notices.succeeded, text.backgroundOrganized), text);
  const [path, setPath] = useState<readonly string[]>(start);
  const [shown, setShown] = useState<{ key: string; listing: DirectoryListing } | null>(null);
  const [version, setVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ key: string; matches: FolderMatch[] } | null>(null);
  const rootId = items[0].rootId;
  const term = query.trim();
  const key = `${version}/${path.join('/')}`;
  const searchKey = `${key}/${term}`;
  // A folder cannot be moved into itself or below itself.
  const moved = items.map(selectionPath);
  const open = (target: readonly string[]) => {
    const address = target.join('/');
    return !moved.some((source) => address === source || address.startsWith(source + '/'));
  };

  useEffect(() => {
    let current = true;
    void read(path).catch((error): DirectoryListing => {
      reportException('moveSheet', 'read', error);
      return { status: 'unavailable' };
    }).then((listing) => { if (current) setShown({ key, listing }); });
    return () => { current = false; };
  // The reader is recreated on every render of the library; the key says when to read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!term) return;
    let current = true;
    const timer = setTimeout(() => {
      void search([], term).catch((error): FolderMatch[] => {
        reportException('moveSheet', 'search', error);
        return [];
      }).then((matches) => { if (current) setFound({ key: searchKey, matches }); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchKey]);

  const listing = shown?.key === key ? shown.listing : null;
  const complete = listing?.status === 'complete' ? listing : null;
  const matches = found?.key === searchKey ? found.matches : null;
  // The managed folder goes by its own name, not by a word for "home".
  const rootName = complete?.label ?? text.home;
  const rows: Row[] = (term
    ? (matches ?? []).map((row) => ({ ...row,
      location: text.moveLocation([rootName, ...row.location.split(' / ').filter(Boolean)].join(' › ')) }))
    : (complete?.entries ?? []).filter((entry) => entry.kind === 'folder').map((entry) => ({
      path: [...path, entry.name], label: entry.displayName || entry.name,
    })))
    .filter((row) => open(row.path))
    .sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true }));
  const busy = term ? !matches : !complete && !listing;
  const allowed = !!complete && complete.rootId === rootId && !!buildMoveTargets(items, path);
  // The whole way from the managed folder, so it is clear where the shown folder is.
  const name = [rootName, ...path.slice(0, -1),
    ...(path.length ? [complete?.directoryLabel || path[path.length - 1]] : [])].join(' › ');

  function requestFolder() {
    Alert.prompt(text.createFolder, undefined, [
      { text: text.cancel, style: 'cancel' },
      { text: text.createFolder, onPress: (value?: string) => {
        if (!value) return;
        notices.setNotice('');
        void createFolder(path, value).then((created) => {
          if (created) notices.succeed();
          else notices.setNotice(text.renameBlocked);
          if (created) setVersion((current) => current + 1);
        });
      } },
    ], 'plain-text');
  }

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <View style={[styles.sheet, { backgroundColor: colors.card }]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel={text.cancel} testID="move.cancel"
            onPress={onCancel} style={styles.icon}>
            <SymbolView name="xmark" size={18} tintColor={colors.text} />
          </Pressable>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{text.moveCount(items.length)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={text.createFolder} testID="move.create-folder"
            disabled={!complete} onPress={requestFolder} style={[styles.icon, !complete && styles.off]}>
            <SymbolView name="folder.badge.plus" size={22} tintColor={colors.primary} />
          </Pressable>
        </View>
        <View style={styles.notice} {...status.header}>{status.card}</View>
        <View style={[styles.search, { backgroundColor: colors.background }]}>
          <SymbolView name="magnifyingglass" size={16} tintColor={colors.text} />
          <TextInput value={query} onChangeText={setQuery} placeholder={text.searchFolders} testID="move.search"
            autoCorrect={false} clearButtonMode="while-editing" returnKeyType="search"
            style={[styles.searchInput, { color: colors.text }]} />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={path.length ? text.parentFolder : text.home}
          testID="move.back" disabled={!path.length} onPress={() => { setQuery(''); setPath(path.slice(0, -1)); }}
          style={[styles.location, { borderColor: colors.border }]}>
          <SymbolView name={path.length ? 'chevron.left' : 'house'} size={18} tintColor={path.length ? colors.primary : colors.text} />
          {/* A long way is cut at the front: the folder itself stays readable. */}
          <Text numberOfLines={1} ellipsizeMode="head" style={[styles.locationName, { color: colors.text }]}>{name}</Text>
        </Pressable>
        <FlatList data={rows} keyboardShouldPersistTaps="handled" keyExtractor={(row) => row.path.join('/')}
          ListEmptyComponent={busy ? <ActivityIndicator style={styles.empty} /> : <Text style={[styles.empty, { color: colors.text }]}>
            {listing && listing.status !== 'complete' ? text.folderUnavailable : term ? text.noFolderFound : text.noFolders}
          </Text>}
          renderItem={({ item }) => (
            <Pressable accessibilityRole="button" testID={`move.folder.${item.label}`}
              onPress={() => { setQuery(''); setPath(item.path); }}
              style={({ pressed }) => [styles.row, { borderColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
              <SymbolView name="folder" size={20} tintColor={colors.text} />
              <View style={styles.rowText}>
                <Text numberOfLines={1} style={[styles.rowName, { color: colors.text }]}>{item.label}</Text>
                {!!item.location && <Text numberOfLines={1} style={[styles.rowLocation, { color: colors.text }]}>{item.location}</Text>}
              </View>
              <SymbolView name="chevron.right" size={13} tintColor={colors.border} />
            </Pressable>
          )} />
        <Pressable accessibilityRole="button" testID="library.move-here" disabled={!allowed} onPress={() => onMove(path)}
          style={({ pressed }) => [styles.move, { backgroundColor: colors.primary, opacity: !allowed ? 0.4 : pressed ? 0.7 : 1 }]}>
          <Text style={styles.moveText}>{text.moveHere}</Text>
        </Pressable>
        {status.panel}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: 'row', alignItems: 'center' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.4 },
  // Beside the new-folder button, without moving the title.
  notice: { position: 'absolute', top: 16, right: 64 },
  title: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, paddingHorizontal: 10, height: 36, marginVertical: 8 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },
  location: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 12, minHeight: 48 },
  locationName: { flex: 1, fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth },
  rowText: { flex: 1 },
  rowName: { fontSize: 15 },
  rowLocation: { fontSize: 12, opacity: 0.6 },
  empty: { paddingVertical: 24, textAlign: 'center' },
  move: { minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  moveText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
});
