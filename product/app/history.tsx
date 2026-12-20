import { reportException } from '../src/diagnostics.ts';
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { ActionButton as Button, ui } from '../src/ui';

import { useLabels } from '../src/labels';
import { clearPlayback, getPlaybackHistory, type HistoryRow } from '../src/mediaIndex';
import { openLibraryMedia } from '../src/openLibraryMedia';
import { readPlaybackSettings } from '../src/playbackSettings';
import { activeRootId } from '../src/rootFiles';

const pageSize = 50;

export default function History() {
  const db = useSQLiteContext();
  const text = useLabels();
  const { colors } = useTheme();
  const [root, setRoot] = useState<string | null>(null);
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [more, setMore] = useState(false);
  const [notice, setNotice] = useState('');
  const [recording, setRecording] = useState(true);
  const inFlight = useRef(false);

  async function reload(scope: string) {
    const page = await getPlaybackHistory(db, scope, pageSize);
    setRows(page);
    setMore(page.length === pageSize);
  }

  useFocusEffect(useCallback(() => {
    let active = true;
    void (async () => {
      const scope = await activeRootId();
      const { recordHistory } = await readPlaybackSettings(db);
      const page = scope ? await getPlaybackHistory(db, scope, pageSize) : [];
      if (active) {
        setRoot(scope);
        setRecording(recordHistory);
        setRows(page);
        setMore(page.length === pageSize);
        setNotice('');
      }
    })().catch((error) => { reportException('history', 'load', error);
      if (active) {
        setRoot(null);
        setRows([]);
        setMore(false);
        setNotice(text.readError);
      }
    });
    return () => { active = false; };
  }, [db, text]));

  function perform(action: (scope: string) => Promise<void>) {
    if (!root || inFlight.current) return;
    inFlight.current = true;
    setNotice('');
    void action(root).catch((error) => { reportException('history', 'action', error); return setNotice(text.saveError); }).finally(() => { inFlight.current = false; });
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" testID="screen.history" style={[ui.heading, { color: colors.text }]}>
        {text.history}
      </Text>
      {!!notice && <Text accessibilityRole="alert" style={{ color: colors.text }}>{notice}</Text>}
      {!recording && <Text style={{ color: colors.text }}>{text.historyOff}</Text>}
      {rows.length > 0 && <Button title={text.clearHistory} onPress={() => {
        Alert.alert(text.clearHistory, undefined, [
          { text: text.cancel, style: 'cancel' },
          { text: text.clearHistory, style: 'destructive', onPress: () => perform(async (scope) => {
            await clearPlayback(db, scope);
            await reload(scope);
          }) },
        ]);
      }} />}
      <FlatList data={rows} keyExtractor={({ id }) => id} renderItem={({ item }) => {
        const seconds = Math.floor(item.position_ms / 1000);
        const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        return (
          <View style={[styles.row, { borderBottomColor: colors.border }]}>
            <Pressable accessibilityRole="button" style={styles.name} onPress={() => perform(async (scope) => {
              const opened = await openLibraryMedia(db, {
                rootId: scope, path: item.relative_path, identity: item.provider_id,
                kind: 'video', dismissTitle: text.closeViewer, speedTitle: text.speed, cancelTitle: text.cancel,
              });
              if (!opened) setNotice(text.mediaUnavailable);
              else await reload(scope);
            })}>
              <Text numberOfLines={1} style={{ color: colors.text }}>{item.display_name || item.name}</Text>
              <Text testID={`history.position.${item.name}`} style={{ color: colors.text }}>{time}</Text>
            </Pressable>
            <Button title={text.removeHistory} onPress={() => perform(async (scope) => {
              await clearPlayback(db, scope, item.id);
              await reload(scope);
            })} />
          </View>
        );
      }}
      ListEmptyComponent={<Text style={{ color: colors.text }}>{text.historyEmpty}</Text>}
      ListFooterComponent={more ? <Button title={text.more} onPress={() => perform(async (scope) => {
        const page = await getPlaybackHistory(db, scope, pageSize, rows.length);
        setRows((current) => [...current, ...page.filter((row) => !current.some((prior) => prior.id === row.id))]);
        setMore(page.length === pageSize);
      })} /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 20, gap: 10 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  name: { flex: 1, minHeight: 48, justifyContent: 'center' },
});
