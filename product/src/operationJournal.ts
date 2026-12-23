import type { SQLiteDatabase } from 'expo-sqlite';

type JournalDatabase = Pick<SQLiteDatabase, 'withExclusiveTransactionAsync' | 'runAsync'>;

type MoveItem = {
  id: string;
  itemId: string;
  source: string;
  destination: string;
  fingerprint: string | null;
};

export async function recordMovePlan(
  db: JournalDatabase,
  plan: { id: string; rootId: string; items: readonly MoveItem[]; now: number; kind?: 'move' | 'archive_retire' | 'trash' },
): Promise<void> {
  if (plan.items.length === 0) throw new Error('A file operation requires at least one item');
  await db.withExclusiveTransactionAsync(async (tx) => {
    const root = await tx.getFirstAsync(
      "SELECT id FROM roots WHERE id = ? AND access_state = 'accessible';", plan.rootId,
    );
    if (!root) throw new Error('The operation root is unavailable');
    await tx.runAsync(
      `INSERT INTO operations (id, root_id, kind, state, created_at, updated_at)
       VALUES (?, ?, ?, 'planned', ?, ?);`,
      plan.id, plan.rootId, plan.kind ?? 'move', plan.now, plan.now,
    );
    for (const [index, item] of plan.items.entries()) {
      if (!item.source || !item.destination || item.source === item.destination) {
        throw new Error('The operation source and destination must be distinct');
      }
      if (await tx.getFirstAsync(UNSETTLED_AT, plan.rootId, item.source, item.destination)) {
        throw new Error('An earlier operation on this file is not settled');
      }
      const inserted = await tx.runAsync(
        `INSERT INTO operation_items (id, operation_id, "order", item_id, source_locator,
            destination_locator, expected_fingerprint, state)
         SELECT ?, ?, ?, id, ?, ?, ?, 'planned' FROM items
         WHERE id = ? AND root_id = ? AND relative_path = ? AND state = 'active';`,
        item.id, plan.id, index + 1, item.source, item.destination, item.fingerprint,
        item.itemId, plan.rootId, item.source,
      );
      if (inserted.changes !== 1) throw new Error('The planned file no longer matches the index');
    }
  });
}

/** A started move that still names one of these two paths, or a folder around or inside them. */
const UNSETTLED_AT = `SELECT 1 FROM operation_items AS task JOIN operations AS op ON op.id = task.operation_id,
    (SELECT ?2 AS path UNION ALL SELECT ?3) AS wanted,
    (SELECT 'source' AS side UNION ALL SELECT 'destination') AS end
  WHERE op.root_id = ?1 AND op.kind IN ('move', 'archive_retire', 'trash')
    AND task.state IN ('running', 'destination_verified', 'source_removed', 'needs_recovery')
    AND instr(CASE end.side WHEN 'source' THEN task.source_locator ELSE task.destination_locator END || '/', wanted.path || '/') = 1
  UNION ALL
  SELECT 1 FROM operation_items AS task JOIN operations AS op ON op.id = task.operation_id,
    (SELECT ?2 AS path UNION ALL SELECT ?3) AS wanted
  WHERE op.root_id = ?1 AND op.kind IN ('move', 'archive_retire', 'trash')
    AND task.state IN ('running', 'destination_verified', 'source_removed', 'needs_recovery')
    AND instr(wanted.path || '/', task.source_locator || '/') = 1
  LIMIT 1;`;

/** Closes a move whose file is at neither path: there is nothing left to finish or undo. */
export async function closeGoneMove(db: JournalDatabase, ids: { operation: string; item: string }) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync(
      "UPDATE operation_items SET state = 'cancelled', error_code = 'gone' WHERE id = ? AND operation_id = ?;",
      ids.item, ids.operation,
    );
    await updateMoveOperationState(tx, ids.operation);
  });
}

export type ItemState = 'planned' | 'running' | 'destination_verified' | 'source_removed' | 'committed' | 'needs_recovery';

const transitions: Record<ItemState, readonly ItemState[]> = {
  planned: ['running'],
  running: ['destination_verified', 'needs_recovery'],
  destination_verified: ['source_removed', 'needs_recovery'],
  source_removed: ['committed', 'needs_recovery'],
  committed: [],
  // Recovery requires the caller to verify both paths again before resuming.
  needs_recovery: ['destination_verified'],
};

export async function advanceJournalItem(
  db: JournalDatabase,
  ids: { operation: string; item: string },
  from: ItemState,
  to: ItemState,
): Promise<boolean> {
  if (!transitions[from].includes(to)) throw new Error('Invalid operation state transition');
  const update = await db.runAsync(
    `UPDATE operation_items SET state = ?,
       verified = CASE WHEN ? = 'destination_verified' THEN 1 ELSE verified END
     WHERE operation_id = ? AND id = ? AND state = ?
       AND (? NOT IN ('source_removed', 'committed') OR verified = 1);`,
    to, to, ids.operation, ids.item, from, to,
  );
  return update.changes === 1;
}

/** Cancel only an unstarted move or a move whose original and destination were verified unchanged. */
export async function cancelJournalMove(
  db: JournalDatabase, ids: { operation: string; item: string }, from: 'planned' | 'running' | 'needs_recovery',
): Promise<boolean> {
  let cancelled = false;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const updated = await tx.runAsync(
      `UPDATE operation_items SET state = 'cancelled', error_code = 'unchanged'
       WHERE id = ? AND operation_id = ? AND state = ? AND verified = 0;`, ids.item, ids.operation, from,
    );
    if (updated.changes !== 1) return;
    await tx.runAsync(
      `UPDATE trash SET state = 'held' WHERE state = 'restoring' AND id = (
         SELECT task.temporary_locator FROM operation_items task JOIN operations op ON op.id = task.operation_id
         WHERE task.id = ? AND op.id = ? AND op.kind = 'trash_restore'
       );`, ids.item, ids.operation,
    );
    await updateMoveOperationState(tx, ids.operation);
    cancelled = true;
  });
  return cancelled;
}

export async function updateMoveOperationState(db: Pick<SQLiteDatabase, 'runAsync'>, operation: string) {
  await db.runAsync(
    `UPDATE operations SET updated_at = ?, state = CASE
       WHEN EXISTS (SELECT 1 FROM operation_items WHERE operation_id = ? AND state NOT IN ('committed', 'cancelled')) THEN 'running'
       WHEN NOT EXISTS (SELECT 1 FROM operation_items WHERE operation_id = ? AND state <> 'committed') THEN 'committed'
       WHEN EXISTS (SELECT 1 FROM operation_items WHERE operation_id = ? AND state = 'committed') THEN 'partial'
       ELSE 'cancelled' END WHERE id = ?;`, Date.now(), operation, operation, operation, operation,
  );
}
