import { reportException } from '../src/diagnostics.ts';
import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { Button, FlatList, StyleSheet, Text, View } from 'react-native';

import { useLabels } from '../src/labels';
import { getFavorites, setFavorite, type MediaRow } from '../src/mediaIndex';
import { activeRootId } from '../src/rootFiles';

const pageSize = 50;

export default function Favorites() {
  const db = useSQLiteContext();
  const text = useLabels();
  const { colors } = useTheme();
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

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" testID="screen.favorites" style={[styles.title, { color: colors.text }]}>
        {text.favorites}
      </Text>
      {error && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.readError}</Text>}
      <FlatList
        data={rows}
        keyExtractor={({ id }) => id}
        renderItem={({ item }) => (
          <View style={[styles.row, { borderBottomColor: colors.border }]}>
            <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>{item.name}</Text>
            <Button title={text.removeFavorite} disabled={loading} onPress={() => { void remove(item); }} />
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
  title: { fontSize: 24, fontWeight: '600' },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  name: { flex: 1 },
});
