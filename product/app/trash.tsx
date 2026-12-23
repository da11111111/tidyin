import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, FlatList, Text, useWindowDimensions, View } from 'react-native';
import { ActionButton, ui, HeaderLine } from '../src/ui';
import { ScreenBackButton } from '../src/ScreenBackButton';

import { useLabels } from '../src/labels';
import { markLibraryChanged } from '../src/libraryChanged';
import { useStatusCard } from '../src/StatusCard';
import { combineStatus } from '../src/statusSummary';
import { useNotices } from '../src/useNotices';
import { reportException } from '../src/diagnostics.ts';
import { activeRootId } from '../src/rootFiles';
import { listTrash, purgeTrashEntry, reconcileTrashRestores, refreshRetentionClock, restoreTrash, type TrashRow } from '../src/trash';
import { readSetting } from '../src/database';
import { gridColumns, type GridColumns } from '../src/LibraryGridPopover';
import { libraryStyles } from '../src/libraryStyles';
import { TrashGridItem } from '../src/TrashGridItem';
import { EmptyState } from '../src/EmptyState';

export default function Trash() {
  const db = useSQLiteContext();
  const { colors } = useTheme();
  const text = useLabels();
  const router = useRouter();
  const focused = useIsFocused();
  const { width } = useWindowDimensions();
  const acting = useRef(false);
  const [columns, setColumns] = useState<GridColumns>(3);
  const [rows, setRows] = useState<TrashRow[]>([]);
  const [root, setRoot] = useState<string | null>(null);
  const notices = useNotices(text);
  const { setNotice } = notices;
  const status = useStatusCard(combineStatus(undefined, notices.failures, notices.succeeded, text.backgroundOrganized), text);

  useFocusEffect(useCallback(() => {
    let focused = true;
    void (async () => {
      const savedColumns = await readSetting(db, 'libraryColumns').catch((error) => {
        reportException('trash', 'readLayout', error);
        return undefined;
      });
      const layout = gridColumns.find((choice) => choice === savedColumns);
      if (focused && layout) setColumns(layout);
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
  }, [db, setNotice, text]));

  async function restore(entries: readonly TrashRow[], newParent?: readonly string[]) {
    if (!root || acting.current || !entries.length) return;
    acting.current = true;
    setNotice('');
    const choose: TrashRow[] = [];
    let failures = 0;
    const here = entries.filter((item) => item.root_id === root);
    try {
      for (const item of here) {
        const outcome = await restoreTrash(db, root, item, newParent);
        if (outcome === 'committed') markLibraryChanged();
        if (outcome === 'choose_destination') choose.push(item);
        else if (outcome !== 'committed') failures++;
      }
      setRows(await listTrash(db, root));
      if (failures) setNotice(text.restoreFailed);
      else if (here.length < entries.length) setNotice(text.restoreNeedsFolder);
      else if (!choose.length) notices.succeed();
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
          const purged = await purgeTrashEntry(db, item.root_id, item.id, true, root);
          setRows(await listTrash(db, root));
          if (purged) notices.succeed();
          else setNotice(text.purgeFailed);
        })().catch((error) => { reportException('trash', 'purge', error); setNotice(text.purgeFailed); })
          .finally(() => { acting.current = false; });
      } },
    ]);
  }

  return (
    <View style={[libraryStyles.page, { backgroundColor: colors.background }]}>
      <View style={libraryStyles.noticeHeader} {...status.header}>
        <HeaderLine />
        <ScreenBackButton destination="/settings" label={text.settings} testID="trash.back" />
        <Text accessibilityRole="header" testID="screen.trash" style={[ui.heading, { color: colors.text }]}>{text.trash}</Text>
        {status.card}
      </View>
      {rows.length > 0 && <ActionButton title={text.restoreAll} onPress={() => { void restore(rows); }} />}
      <FlatList
        // The grid keeps its own narrow edge.
        style={{ marginHorizontal: -12 }}
        key={columns}
        testID={`trash.layout.${columns}`}
        numColumns={columns}
        data={rows}
        keyExtractor={({ id }) => id}
        renderItem={({ item }) => focused && root ? <TrashGridItem item={item} rootId={root} columns={columns}
          width={width} visible={focused} text={text} onRestore={() => { void restore([item]); }}
          onPurge={() => confirmPurge(item)} /> : null}
        ListEmptyComponent={<EmptyState symbol="trash" label={text.trashEmpty} />}
      />
      {status.panel}
    </View>
  );
}
