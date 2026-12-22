import type { SQLiteDatabase } from 'expo-sqlite';

import { sameEntryIdentity } from './fileIdentity.ts';

/** Favorites, history and covers are no longer shown once their row is replaced:
 * when a share's numbers changed, or when the folder was chosen again, which
 * registers it anew. Move them to the current row of the same file at the same
 * path in the selected folder. */
export async function restoreDetachedMarks(db: SQLiteDatabase, rootId: string): Promise<number> {
  const pairs = await db.getAllAsync<{ old: string; current: string; before: string; after: string }>(
    `SELECT old.id AS old, current.id AS current, old.provider_id AS before, current.provider_id AS after
     FROM items AS old JOIN items AS current ON current.root_id = ? AND current.id <> old.id
       AND current.relative_path = old.relative_path AND current.kind = old.kind AND current.state = 'active'
     WHERE (old.root_id <> current.root_id AND old.state <> 'trashed'
         OR old.state IN ('missing_pending', 'inaccessible')) AND old.id IN (
       SELECT item_id FROM favorites UNION SELECT item_id FROM playback_histories
       UNION SELECT owner_id FROM covers UNION SELECT source_id FROM covers);`,
    rootId,
  );
  const same = pairs.filter(({ before, after }) => sameEntryIdentity(before, after));
  if (!same.length) return 0;
  const moved = new Map(same.map(({ old, current }) => [old, current]));
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const [old, current] of moved) {
      // Whatever was saved on the current row since then wins.
      for (const table of ['favorites', 'playback_histories']) {
        await tx.runAsync(`UPDATE OR IGNORE ${table} SET item_id = ? WHERE item_id = ?;`, current, old);
        await tx.runAsync(`DELETE FROM ${table} WHERE item_id = ?;`, old);
      }
    }
    // A cover moves only when its source picture is available here as well.
    const covers = await tx.getAllAsync<{ owner: string; source: string | null; here: number | null }>(
      `SELECT cover.owner_id AS owner, cover.source_id AS source, source.root_id = ? AS here
       FROM covers AS cover LEFT JOIN items AS source ON source.id = cover.source_id;`, rootId,
    );
    for (const { owner, source, here } of covers) {
      const next = source === null ? null : moved.get(source) ?? (here ? source : undefined);
      const target = moved.get(owner);
      if (next === undefined) continue;
      if (target) {
        await tx.runAsync('UPDATE OR IGNORE covers SET owner_id = ?, source_id = ? WHERE owner_id = ?;', target, next, owner);
        await tx.runAsync('DELETE FROM covers WHERE owner_id = ?;', owner);
      } else if (next !== source) {
        await tx.runAsync('UPDATE covers SET source_id = ? WHERE owner_id = ?;', next, owner);
      }
    }
  });
  return same.length;
}
