import type { SQLiteDatabase } from 'expo-sqlite';

// Expo's exclusive transaction opens a separate connection. Clean references
// explicitly so this also works when foreign key enforcement is off there.
export async function removePurgedIndexItems(tx: Pick<SQLiteDatabase, 'runAsync'>, trashId: string): Promise<void> {
  const items = `SELECT item.id FROM items AS item JOIN trash_members AS member ON member.item_id = item.id
    WHERE member.trash_id = ? AND item.state = 'trashed'`;
  await tx.runAsync(`UPDATE operation_items SET item_id = NULL WHERE item_id IN (${items});`, trashId);
  await tx.runAsync(`UPDATE trash SET item_id = NULL WHERE item_id IN (${items});`, trashId);
  await tx.runAsync(`DELETE FROM favorites WHERE item_id IN (${items});`, trashId);
  await tx.runAsync(`DELETE FROM playback_histories WHERE item_id IN (${items});`, trashId);
  await tx.runAsync(`DELETE FROM thumbnails WHERE item_id IN (${items});`, trashId);
  await tx.runAsync(`DELETE FROM covers WHERE owner_id IN (${items});`, trashId);
  await tx.runAsync(`UPDATE covers SET source_id = NULL WHERE source_id IN (${items});`, trashId);
  await tx.runAsync(`DELETE FROM trash_members WHERE trash_id <> ? AND item_id IN (${items});`, trashId, trashId);
  await tx.runAsync(`UPDATE items SET parent_id = NULL WHERE parent_id IN (${items}) AND id NOT IN (${items});`, trashId, trashId);
  await tx.runAsync(`DELETE FROM items WHERE id IN (${items});`, trashId);
}
