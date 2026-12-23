import { reportException } from '../src/diagnostics.ts';
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, FlatList, StyleSheet, Text, View } from 'react-native';
import { ActionButton as Button, IconButton, ui } from '../src/ui';

import { useLabels } from '../src/labels';
import { useStatusCard } from '../src/StatusCard';
import { combineStatus } from '../src/statusSummary';
import { useNotices } from '../src/useNotices';
import { libraryStyles } from '../src/libraryStyles';
import { restoreDetachedMarks } from '../src/detachedMarks';
import { clearPlayback, getPlaybackHistory, type HistoryRow } from '../src/mediaIndex';
import { openLibraryMedia } from '../src/openLibraryMedia';
import { listPlaylist } from '../src/listPlaylist';
import { failureText, type OpenFailure } from '../src/openFailure';
import { limitHistory, readPlaybackSettings } from '../src/playbackSettings';
import { LibraryCell } from '../src/LibraryCell';
import { MediaCard, MediaCellLayer, useGridColumns, useMediaMenuList } from '../src/MediaGrid';
import { activeRootId } from '../src/rootFiles';
import { playbackTime } from '../src/historyText';
import { EmptyState } from '../src/EmptyState';

const pageSize = 30;

export default function History() {
  const db = useSQLiteContext();
  const router = useRouter();
  const text = useLabels();
  const { colors } = useTheme();
  const [root, setRoot] = useState<string | null>(null);
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [more, setMore] = useState(false);
  const notices = useNotices(text);
  const { setNotice } = notices;
  const status = useStatusCard(combineStatus(undefined, notices.failures, notices.succeeded, text.backgroundOrganized), text);
  const grid = useGridColumns(db, text, () => setNotice(text.saveError));
  const menu = useMediaMenuList<HistoryRow>(grid.columns);
  const [recording, setRecording] = useState(true);
  const inFlight = useRef(false);

  async function reload(scope: string) {
    const page = await getPlaybackHistory(db, scope, pageSize);
    setRows(page);
    setMore(false);
  }

  useFocusEffect(useCallback(() => {
    let active = true;
    void (async () => {
      const scope = await activeRootId();
      const { recordHistory } = await readPlaybackSettings(db);
      if (scope) await restoreDetachedMarks(db, scope).catch((error) => { reportException('history', 'restore', error); });
      await limitHistory(db, 30);
      const page = scope ? await getPlaybackHistory(db, scope, pageSize) : [];
      if (active) {
        setRoot(scope);
        setRecording(recordHistory);
        setRows(page);
        setMore(false);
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
  }, [db, setNotice, text]));

  function perform(action: (scope: string) => Promise<void>) {
    if (!root || inFlight.current) return;
    inFlight.current = true;
    setNotice('');
    void action(root).catch((error) => { reportException('history', 'action', error); return setNotice(text.saveError); }).finally(() => { inFlight.current = false; });
  }

  function open(item: HistoryRow) {
    perform(async (scope) => {
      let failure: OpenFailure | undefined;
      const opened = await openLibraryMedia(db, {
        rootId: scope, path: item.relative_path, identity: item.provider_id,
        kind: 'video', dismissTitle: text.closeViewer, speedTitle: text.speed, cancelTitle: text.cancel,
        unsupportedMessage: text.mediaUnsupported, unreadableMessage: text.mediaUnreadable,
        onFailure: (why) => { failure = why; },
      }, listPlaylist(rows));
      if (!opened) setNotice(failureText(text, failure));
      else await reload(scope);
    });
  }

  function remove(item: HistoryRow) {
    perform(async (scope) => {
      await clearPlayback(db, scope, item.id);
      await reload(scope);
      notices.succeed();
    });
  }

  function confirmClear() {
    Alert.alert(text.clearHistory, undefined, [
      { text: text.cancel, style: 'cancel' },
      { text: text.clearHistory, style: 'destructive', onPress: () => perform(async (scope) => {
        await clearPlayback(db, scope);
        await reload(scope);
        notices.succeed();
      }) },
    ]);
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={libraryStyles.noticeHeader} {...status.header}>
        <Text accessibilityRole="header" testID="screen.history" style={[ui.heading, { color: colors.text }]}>
          {text.history}
        </Text>
        {status.card}
        <View style={{ flex: 1 }} />
        {rows.length > 0 && <IconButton symbol="trash" tint="#FF3B30" label={text.clearHistory} testID="history.clear" onPress={confirmClear} />}
        {grid.control}
      </View>
      {!recording && <Text style={{ color: colors.text }}>{text.historyOff}</Text>}
      <View {...menu.frame} style={styles.grid}>
      <MediaCellLayer.Provider value={menu.activeRow}>
      <FlatList {...menu.list} key={grid.columns} numColumns={grid.columns} CellRendererComponent={LibraryCell} data={rows} keyExtractor={({ id }) => id} renderItem={({ item, index }) => {
        const watched = item.completed === 1;
        const length = item.duration_ms;
        const progress = watched ? 1 : length ? Math.min(1, item.position_ms / length) : 0;
        // A finished video counts as fully watched, wherever the player last stopped.
        const time = length ? playbackTime(watched ? length : item.position_ms) + ' / ' + playbackTime(length)
          : playbackTime(item.position_ms);
        return root ? <MediaCard rootId={root} address={item.relative_path}
          item={{ name: item.name, kind: 'video', stableIdentity: item.provider_id, displayName: item.display_name }}
          columns={grid.columns} text={text} menu={menu.card} index={index} onPress={() => open(item)}
          actions={[
            { id: 'openFolder', title: text.openFolder, symbol: 'folder' },
            { id: 'removeHistory', title: text.removeHistory, symbol: 'clock.badge.xmark', destructive: true },
          ]}
          onAction={(id) => {
            if (id === 'openFolder') router.navigate({ pathname: '/', params: {
              openFolder: item.relative_path.split('/').slice(0, -1).join('/') || '/', returnTo: 'history', highlight: item.name } });
            else remove(item);
          }}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.time}>{time}</Text>
          <View accessible accessibilityLabel={playbackTime(item.position_ms)} testID={`history.position.${item.name}`} style={styles.track}>
            <View style={{ width: `${progress * 100}%`, height: '100%', backgroundColor: colors.primary }} />
          </View>
        </MediaCard> : null;
      }}
      ListEmptyComponent={<EmptyState symbol="clock" label={text.historyEmpty} />}
      ListFooterComponent={more ? <Button title={text.more} onPress={() => perform(async (scope) => {
        const page = await getPlaybackHistory(db, scope, pageSize, rows.length);
        setRows((current) => [...current, ...page.filter((row) => !current.some((prior) => prior.id === row.id))]);
        setMore(false);
      })} /> : undefined}
      />
      </MediaCellLayer.Provider>
      </View>
      {status.panel}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 16, paddingTop: 8, gap: 10 },
  // The same narrow edge as the library grid.
  grid: { flex: 1, marginHorizontal: -12 },
  time: { position: 'absolute', right: 4, bottom: 10, maxWidth: '92%', paddingHorizontal: 4, borderRadius: 4, overflow: 'hidden',
    fontSize: 11, color: '#FFFFFF', backgroundColor: 'rgba(0,0,0,0.6)' },
  track: { position: 'absolute', left: 8, right: 8, bottom: 4, height: 3, borderRadius: 2, overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.35)' },
});
