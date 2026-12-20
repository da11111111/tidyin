import { reportException } from '../src/diagnostics.ts';
import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { ActionSheetIOS, Button, FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useLabels } from '../src/labels';
import { LibraryPreview } from '../src/LibraryPreview';
import { getFavorites, setFavorite, type MediaRow } from '../src/mediaIndex';
import { openLibraryMedia } from '../src/openLibraryMedia';
import { activeRootId } from '../src/rootFiles';
import { ui } from '../src/ui';

const pageSize = 50;

export default function Favorites() {
  const db = useSQLiteContext();
  const text = useLabels();
  const { colors } = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [root, setRoot] = useState<string | null>(null);
  const [rows, setRows] = useState<MediaRow[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useFocusEffect(useCallback(() => {
    let active = true;
    async function load() {
      try {
        const scope = await activeRootId();
        const page = scope ? await getFavorites(db, scope, pageSize) : [];
        if (!active) return;
        setRoot(scope);
        setRows(page);
        setMore(page.length === pageSize);
        setError(false);
      } catch (error) { reportException('favorites', 'load', error);
        if (active) {
          setRoot(null);
          setRows([]);
          setMore(false);
          setError(true);
        }
      }
    }
    void load();
    return () => { active = false; };
  }, [db]));

  async function remove(item: MediaRow) {
    if (!root || loading) return;
    setLoading(true);
    try {
      await setFavorite(db, root, item.id, false);
      const page = await getFavorites(db, root, pageSize);
      setRows(page);
      setMore(page.length === pageSize);
      setError(false);
    } catch (error) { reportException('favorites', 'refresh', error);
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  async function showMore() {
    if (!root || loading) return;
    setLoading(true);
    try {
      const page = await getFavorites(db, root, pageSize, rows.length);
      setRows((current) => {
        const shown = new Set(current.map(({ id }) => id));
        return [...current, ...page.filter(({ id }) => !shown.has(id))];
      });
      setMore(page.length === pageSize);
      setError(false);
    } catch (error) { reportException('favorites', 'update', error);
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  function open(item: MediaRow) {
    if (!root || loading) return;
    if (item.kind === 'folder') {
      router.navigate({ pathname: '/', params: { openFolder: item.relative_path } });
      return;
    }
    setLoading(true);
    void openLibraryMedia(db, {
      rootId: root, path: item.relative_path, identity: item.provider_id, kind: item.kind,
      dismissTitle: text.closeViewer, speedTitle: text.speed, cancelTitle: text.cancel,
      coverTitle: text.setCover, favoriteTitle: text.addFavorite,
    }).then((opened) => { if (!opened) setError(true); })
      .catch((error) => { reportException('favorites', 'open', error); setError(true); })
      .finally(() => setLoading(false));
  }

  function actions(item: MediaRow) {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [text.removeFavorite, text.cancel], destructiveButtonIndex: 0, cancelButtonIndex: 1,
    }, (index) => { if (index === 0) void remove(item); });
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" testID="screen.favorites" style={[ui.heading, { color: colors.text }]}>
        {text.favorites}
      </Text>
      {error && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.readError}</Text>}
      <FlatList
        data={rows} numColumns={3}
        keyExtractor={({ id }) => id}
        renderItem={({ item }) => (
          <View style={{ width: (width - 32) / 3, padding: 4, position: 'relative' }}>
            <Pressable accessibilityRole="button" accessibilityLabel={item.display_name || item.name} disabled={loading}
              onPress={() => open(item)} onLongPress={() => actions(item)}>
              <LibraryPreview rootId={root!} address={item.relative_path}
                item={{ name: item.name, kind: item.kind, stableIdentity: item.provider_id }}
                ratio={1.48} photoLabel={text.photo} videoLabel={text.video} />
              <Text numberOfLines={1} style={{ color: colors.text, paddingVertical: 6, paddingRight: 26 }}>{item.display_name || item.name}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={text.itemActions} onPress={() => actions(item)}
              style={[styles.more, { backgroundColor: colors.background }]}>
              <SymbolView name="ellipsis" size={16} tintColor={colors.text} />
            </Pressable>
          </View>
        )}
        ListEmptyComponent={error ? undefined : <Text style={{ color: colors.text }}>{text.favoritesEmpty}</Text>}
        ListFooterComponent={more ? <Button title={text.more} disabled={loading} onPress={() => { void showMore(); }} /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 20, gap: 10 },
  more: { position: 'absolute', bottom: 3, right: 4, width: 28, height: 28, borderRadius: 8,
    justifyContent: 'center', alignItems: 'center' },
});
