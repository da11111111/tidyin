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
