import type { SQLiteDatabase } from 'expo-sqlite';

type TrashTransaction = Pick<SQLiteDatabase, 'runAsync'>;

/** Call inside the same transaction that commits the index changes. */
export async function removeFinishedTrashRecord(
  tx: TrashTransaction, rootId: string, id: string, state: 'purge_pending' | 'restoring',
): Promise<void> {
  await tx.runAsync(
    `DELETE FROM trash_members WHERE trash_id IN (
       SELECT id FROM trash WHERE root_id = ? AND id = ? AND state = ?
     );`, rootId, id, state,
  );
  const removed = await tx.runAsync(
    'DELETE FROM trash WHERE root_id = ? AND id = ? AND state = ?;', rootId, id, state,
  );
  if (removed.changes !== 1) throw new Error('The finished trash record changed');
}
