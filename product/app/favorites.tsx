import { reportException } from '../src/diagnostics.ts';
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { Button, FlatList, StyleSheet, Text, View } from 'react-native';

import { useLabels } from '../src/labels';
import { MediaCard, useGridColumns, useMediaMenuList } from '../src/MediaGrid';
import { restoreDetachedMarks } from '../src/detachedMarks';
import { getFavorites, setFavorite, type MediaRow } from '../src/mediaIndex';
import { openLibraryMedia } from '../src/openLibraryMedia';
import { listPlaylist } from '../src/listPlaylist';
import { failureText, type OpenFailure } from '../src/openFailure';
import { activeRootId, canSaveToPhotos } from '../src/rootFiles';
import { viewerSaveOptions } from '../src/photoSaving';
import { useStatusCard } from '../src/StatusCard';
import { combineStatus } from '../src/statusSummary';
import { ui, HeaderLine } from '../src/ui';
import { useNotices } from '../src/useNotices';
import { EmptyState } from '../src/EmptyState';

const pageSize = 50;

export default function Favorites() {
  const db = useSQLiteContext();
  const text = useLabels();
  const { colors } = useTheme();
  const router = useRouter();
  const [root, setRoot] = useState<string | null>(null);
  const [rows, setRows] = useState<MediaRow[]>([]);
  const [more, setMore] = useState(false);
  // How many were asked for, so coming back or removing one does not return to the first page.
  const asked = useRef(pageSize);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const notices = useNotices(text);
  const { setNotice } = notices;
  const status = useStatusCard(combineStatus(undefined, notices.failures, notices.succeeded, text.backgroundOrganized), text);
  // `error` also keeps the empty-list line from claiming there are no favorites.
  const fail = useCallback(() => { setError(true); setNotice(text.readError); }, [setNotice, text.readError]);
  const grid = useGridColumns(db, text, fail);
  const menu = useMediaMenuList<MediaRow>(grid.columns);

  useFocusEffect(useCallback(() => {
    let active = true;
    async function load() {
      try {
        const scope = await activeRootId();
        if (scope) await restoreDetachedMarks(db, scope).catch((error) => { reportException('favorites', 'restore', error); });
        const limit = asked.current;
        const page = scope ? await getFavorites(db, scope, limit) : [];
        if (!active) return;
        setRoot(scope);
        setRows(page);
        setMore(page.length === limit);
        setError(false);
      } catch (error) { reportException('favorites', 'load', error);
        if (active) {
          setRoot(null);
          setRows([]);
          setMore(false);
          fail();
        }
      }
    }
    void load();
    return () => { active = false; };
  }, [db, fail]));

  async function remove(item: MediaRow) {
    if (!root || loading) return;
    setLoading(true);
    try {
      await setFavorite(db, root, item.id, false);
      const limit = asked.current;
      const page = await getFavorites(db, root, limit);
      setRows(page);
      setMore(page.length === limit);
      setError(false);
    } catch (error) { reportException('favorites', 'refresh', error);
      fail();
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
      asked.current += pageSize;
      setMore(page.length === pageSize);
      setError(false);
    } catch (error) { reportException('favorites', 'update', error);
      fail();
    } finally {
      setLoading(false);
    }
  }

  function open(item: MediaRow) {
    if (!root || loading) return;
    if (item.kind === 'folder') {
      router.navigate({ pathname: '/', params: { openFolder: item.relative_path, returnTo: 'favorites' } });
      return;
    }
    setLoading(true);
    let failure: OpenFailure | undefined;
    void openLibraryMedia(db, {
      rootId: root, path: item.relative_path, identity: item.provider_id, kind: item.kind,
      dismissTitle: text.closeViewer, speedTitle: text.speed, cancelTitle: text.cancel,
      coverTitle: text.setCover, favoriteTitle: text.addFavorite,
      unsupportedMessage: text.mediaUnsupported, unreadableMessage: text.mediaUnreadable,
      saveOptions: canSaveToPhotos() ? viewerSaveOptions(text) : undefined,
      onFailure: (why) => { failure = why; },
    }, listPlaylist(rows)).then((opened) => { if (!opened) setNotice(failureText(text, failure)); })
      .catch((error) => { reportException('favorites', 'open', error); fail(); })
      .finally(() => setLoading(false));
  }

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={[ui.screenTitle, styles.titleRow]} {...status.header}>
        <HeaderLine />
        <Text accessibilityRole="header" testID="screen.favorites" style={[ui.heading, styles.title, { color: colors.text }]}>
          {text.favorites}
        </Text>
        {status.card}
        {grid.control}
      </View>
      <View {...menu.frame} style={styles.grid}>
          <FlatList {...menu.list} key={grid.columns} numColumns={grid.columns}
            data={rows}
            keyExtractor={({ id }) => id}
            renderItem={({ item, index }) => <MediaCard rootId={root!} address={item.relative_path}
              item={{ name: item.name, kind: item.kind, stableIdentity: item.provider_id, displayName: item.display_name }}
              columns={grid.columns} text={text} disabled={loading} menu={menu.card} index={index}
              onPress={() => open(item)}
              actions={[
                ...(item.kind === 'photo' || item.kind === 'video'
                  ? [{ id: 'openFolder' as const, title: text.openFolder, symbol: 'folder' as const }] : []),
                { id: 'unfavorite' as const, title: text.removeFavorite, symbol: 'star.slash' as const, destructive: true },
              ]}
              onAction={(id) => {
                if (id === 'openFolder') router.navigate({ pathname: '/', params: {
                  openFolder: item.relative_path.split('/').slice(0, -1).join('/') || '/', returnTo: 'favorites', highlight: item.name } });
                else void remove(item);
              }} />}
            ListEmptyComponent={error ? undefined : <EmptyState symbol="star" label={text.favoritesEmpty} />}
            ListFooterComponent={more ? <Button title={text.more} disabled={loading} onPress={() => { void showMore(); }} /> : undefined}
          />
      </View>
      {status.panel}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 16, paddingTop: 8, gap: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flex: 1 },
  // The same narrow edge as the library grid.
  grid: { flex: 1, marginHorizontal: -12 },
});
