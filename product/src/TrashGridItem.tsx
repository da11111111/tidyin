import { useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { verifiedTrashOwner } from './archiveDisposal';
import { reportException } from './diagnostics';
import { LibraryPreviewView } from './LibraryPreview';
import { libraryStyles } from './libraryStyles';
import type { useLabels } from './labels';
import { useLanguage } from './language';
import { formatBytes } from './storageFormat';
import { getThumbnail, observeFile } from './rootFiles';
import { createThumbnailRequests } from './thumbnailRequests';
import { trashTimeLeft, trashPreviewSource, type TrashMediaMember } from './trashGrid';
import type { TrashRow } from './trashTypes';
import type { GridColumns } from './LibraryGridPopover';

const requestThumbnail = createThumbnailRequests(getThumbnail);

function useTrashThumbnail(rootId: string, item: TrashRow, enabled: boolean) {
  const db = useSQLiteContext();
  const key = JSON.stringify([rootId, item.id, item.trash_locator, item.fingerprint, item.state]);
  const [result, setResult] = useState<{ key: string; uri: string | null }>();
  useEffect(() => {
    if (!enabled || item.state !== 'held' || !['photo', 'video', 'folder'].includes(item.kind)) return;
    const controller = new AbortController();
    async function load() {
      if (!await verifiedTrashOwner(db, rootId, item.trash_locator) || controller.signal.aborted) return;
      const owner = await observeFile(rootId, item.trash_locator);
      if (owner.state !== 'present' || owner.fingerprint !== item.fingerprint || controller.signal.aborted) return;
      let member: TrashMediaMember | null = null;
      if (item.kind === 'folder') {
        member = await db.getFirstAsync<TrashMediaMember>(
          `SELECT item.relative_path, item.provider_id, item.kind FROM trash_members AS member
           JOIN items AS item ON item.id = member.item_id
           WHERE member.trash_id = ? AND member.previous_state = 'active' AND item.root_id = ?
             AND item.state = 'trashed' AND item.kind IN ('photo', 'video') AND item.provider_id IS NOT NULL
           ORDER BY CASE item.kind WHEN 'photo' THEN 0 ELSE 1 END, item.relative_path LIMIT 1;`, item.id, item.root_id,
        );
      }
      const source = trashPreviewSource(item, member);
      if (!source || controller.signal.aborted) return;
      const uri = await requestThumbnail([rootId, source.path, source.identity, source.kind === 'video', 0], controller.signal);
      if (!controller.signal.aborted) setResult({ key, uri });
    }
    void load().catch((error) => { if (!controller.signal.aborted) reportException('trash', 'thumbnail', error); });
    return () => controller.abort();
  }, [db, enabled, item, key, rootId]);
  return enabled && result?.key === key ? result.uri : null;
}

export function TrashGridItem({ item, rootId, columns, width, visible, text, onRestore, onPurge }: {
  item: TrashRow; rootId: string; columns: GridColumns; width: number; visible: boolean;
  text: ReturnType<typeof useLabels>; onRestore: () => void; onPurge: () => void;
}) {
  const { colors } = useTheme();
  const { language } = useLanguage();
  const uri = useTrashThumbnail(rootId, item, visible);
  const left = trashTimeLeft(item.elapsed_ms);
  const remaining = left.unit === 'days' ? text.trashDays(left.count)
    : left.unit === 'hours' ? text.trashHours(left.count)
      : left.unit === 'underHour' ? text.trashUnderHour : text.trashExpired;
  const preview = { name: item.name, kind: item.kind, stableIdentity: item.fingerprint };
  const originalParent = item.original_locator.split('/').slice(0, -1).join('/');
  return <View style={[{ width: (width - 8) / columns }, libraryStyles.gridCell]}>
    <LibraryPreviewView item={preview} data={{ uri }} ratio={1} grid photoLabel={text.photo} videoLabel={text.video} />
    <Text numberOfLines={1} testID={`trash.item.${item.name}`} style={[styles.name, { color: colors.text }]}>{item.name}</Text>
    <Text numberOfLines={1} testID={`trash.remaining.${item.name}`}
      style={[styles.detail, { color: left.unit === 'days' ? colors.text : colors.notification }]}>{remaining}</Text>
    {item.size_bytes !== null &&
      <Text numberOfLines={1} style={[styles.detail, { color: colors.text }]}>{formatBytes(item.size_bytes, language)}</Text>}
    {!!originalParent && <Text numberOfLines={1} style={[styles.detail, { color: colors.text }]}>{originalParent}</Text>}
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={text.restore + ': ' + item.name}
        accessibilityState={{ disabled: item.state !== 'held' }} disabled={item.state !== 'held'}
        testID={`trash.restore.${item.name}`} onPress={onRestore} style={styles.action}>
        <SymbolView name="arrow.uturn.backward" size={20} tintColor={item.state === 'held' && item.root_id === rootId ? colors.primary : colors.border} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={text.purge + ': ' + item.name}
        testID={`trash.purge.${item.name}`} onPress={onPurge} style={styles.action}>
        <SymbolView name="trash" size={20} tintColor={colors.notification} />
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  name: { fontSize: 14, minHeight: 24, textAlign: 'center', textAlignVertical: 'center' },
  detail: { fontSize: 12, textAlign: 'center' },
  actions: { flexDirection: 'row' },
  action: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
