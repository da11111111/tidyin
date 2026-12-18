import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, FlatList, StyleSheet, Text, View } from 'react-native';
import { ActionButton as Button, ui } from '../src/ui';
import { ScreenBackButton } from '../src/ScreenBackButton';

import { useLabels } from '../src/labels';
import { reportException } from '../src/diagnostics.ts';
import { activeRootId } from '../src/rootFiles';
import { listTrash, purgeTrashEntry, reconcileTrashRestores, refreshRetentionClock, restoreTrash, type TrashRow } from '../src/trash';
import { trashRetentionMs } from '../src/trashPlan';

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
      if (scope) {
        await reconcileTrashRestores(db, scope);
        await refreshRetentionClock(db, scope);
      }
      const entries = scope ? await listTrash(db, scope) : [];
      if (focused) {
        setRoot(scope);
        setRows(entries);
        setNotice('');
      }
    })().catch((error) => { reportException('trash', 'load', error); if (focused) setNotice(text.readError); });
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
        { text: text.chooseRestoreFolder, onPress: () => router.navigate({
          pathname: '/', params: { restoreTrash: choose.map((entry) => entry.id).join(',') },
        }) },
      ]);
    } catch (error) {
      reportException('trash', 'restore', error);
      setNotice(text.restoreFailed);
    } finally {
      acting.current = false;
    }
  }

  function confirmPurge(item: TrashRow) {
    if (!root || acting.current) return;
    Alert.alert(text.purge, text.confirmPurge, [
      { text: text.cancel, style: 'cancel' },
      { text: text.purge, style: 'destructive', onPress: () => {
        if (acting.current) return;
        acting.current = true;
        void (async () => {
          setNotice('');
          if (!await purgeTrashEntry(db, root, item.id, true)) setNotice(text.purgeFailed);
          setRows(await listTrash(db, root));
        })().catch((error) => { reportException('trash', 'purge', error); setNotice(text.purgeFailed); })
          .finally(() => { acting.current = false; });
      } },
    ]);
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenBackButton destination="/settings" label={text.settings} testID="trash.back" />
      <Text accessibilityRole="header" testID="screen.trash" style={[ui.heading, { color: colors.text }]}>{text.trash}</Text>
      {!!notice && <Text accessibilityRole="alert" style={{ color: colors.text }}>{notice}</Text>}
      {rows.length > 0 && <Button title={text.restoreAll} onPress={() => { void restore(rows); }} />}
      <FlatList
        data={rows}
        keyExtractor={({ id }) => id}
        renderItem={({ item }) => <View style={styles.row}>
          <Text testID={`trash.item.${item.name}`} style={{ color: colors.text }}>{item.name}</Text>
          <Text style={{ color: colors.text }}>{item.original_locator}</Text>
          <Text style={{ color: colors.text }}>{text.trashDays(Math.max(0, Math.ceil((trashRetentionMs - item.elapsed_ms) / 86_400_000)))}</Text>
          {item.state === 'held' && <Button title={text.restore} testID={`trash.restore.${item.name}`}
            onPress={() => { void restore([item]); }} />}
          <Button title={text.purge} testID={`trash.purge.${item.name}`} color={colors.notification} onPress={() => confirmPurge(item)} />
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
