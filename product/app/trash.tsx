import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Button, FlatList, StyleSheet, Text, View } from 'react-native';

import { useLabels } from '../src/labels';
import { activeRootId } from '../src/rootFiles';
import { listTrash, reconcileTrashRestores, restoreTrash, type TrashRow } from '../src/trash';

export default function Trash() {
  const db = useSQLiteContext();
  const { colors } = useTheme();
  const text = useLabels();
  const router = useRouter();
  const acting = useRef(false);
  const [rows, setRows] = useState<TrashRow[]>([]);
  const [root, setRoot] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  useFocusEffect(useCallback(() => {
    let focused = true;
    void (async () => {
      const scope = await activeRootId();
      if (scope) await reconcileTrashRestores(db, scope);
      const entries = scope ? await listTrash(db, scope) : [];
      if (focused) {
        setRoot(scope);
        setRows(entries);
        setNotice('');
      }
    })().catch(() => { if (focused) setNotice(text.readError); });
    return () => { focused = false; };
  }, [db, text]));

  async function restore(entries: readonly TrashRow[], newParent?: readonly string[]) {
    if (!root || acting.current || !entries.length) return;
    acting.current = true;
    setNotice('');
    const choose: TrashRow[] = [];
    let failures = 0;
    try {
      for (const item of entries) {
        const outcome = await restoreTrash(db, root, item, newParent);
        if (outcome === 'choose_destination') choose.push(item);
        else if (outcome !== 'committed') failures++;
      }
      setRows(await listTrash(db, root));
      if (failures) setNotice(text.restoreFailed);
      if (choose.length) Alert.alert(text.restoreWhere, undefined, [
        { text: text.cancel, style: 'cancel' },
        { text: text.restoreToRoot, onPress: () => { void restore(choose, []); } },
      ]);
    } catch {
      setNotice(text.restoreFailed);
    } finally {
      acting.current = false;
    }
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Button title={text.settings} onPress={() => router.back()} />
      <Text accessibilityRole="header" testID="screen.trash" style={{ color: colors.text }}>{text.trash}</Text>
      {!!notice && <Text accessibilityRole="alert" style={{ color: colors.text }}>{notice}</Text>}
      {rows.length > 0 && <Button title={text.restoreAll} onPress={() => { void restore(rows); }} />}
      <FlatList
        data={rows}
        keyExtractor={({ id }) => id}
        renderItem={({ item }) => <View style={styles.row}>
          <Text style={{ color: colors.text }}>{item.name}</Text>
          <Text style={{ color: colors.text }}>{item.original_locator}</Text>
          <Text style={{ color: colors.text }}>{text.trashDays(Math.max(0, Math.ceil((item.expires_at - Date.now()) / 86_400_000)))}</Text>
          <Button title={text.restore} onPress={() => { void restore([item]); }} />
        </View>}
        ListEmptyComponent={<Text style={{ color: colors.text }}>{text.trashEmpty}</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 20, gap: 10 },
  row: { paddingVertical: 8 },
});
