import type { SQLiteDatabase } from 'expo-sqlite';

import { executeMove, reconcileMove, type FileObservation } from './moveRecovery.ts';
import { advanceJournalItem, type ItemState } from './operationJournal.ts';

type SavedMove = {
  rootId: string;
  itemId: string;
  source: string;
  destination: string;
  fingerprint: string | null;
  state: 'planned' | 'running' | 'destination_verified' | 'source_removed' | 'needs_recovery' | 'committed';
};

type FilePort = {
  observeFile: (rootId: string, path: string) => Promise<FileObservation>;
  moveExclusive: (rootId: string, address: { source: string; destination: string; fingerprint: string }) => Promise<void>;
};

export async function runFileMove(
  db: Pick<SQLiteDatabase, 'withExclusiveTransactionAsync' | 'runAsync' | 'getFirstAsync'>,
  ids: { operation: string; item: string },
  files: FilePort,
): Promise<'blocked' | 'pending' | 'committed'> {
  const saved = await db.getFirstAsync<SavedMove>(
    `SELECT operation.root_id AS rootId, task.item_id AS itemId,
      task.source_locator AS source, task.destination_locator AS destination,
      task.expected_fingerprint AS fingerprint, task.state AS state
     FROM operation_items AS task JOIN operations AS operation ON task.operation_id = operation.id
     JOIN items AS indexed ON task.item_id = indexed.id AND indexed.root_id = operation.root_id
     WHERE operation.id = ? AND task.id = ? AND operation.kind = 'move' AND indexed.kind <> 'folder';`,
    ids.operation, ids.item,
  );
  if (!saved?.fingerprint) return 'blocked';
  if (saved.state === 'committed') return 'committed';
  const address = { source: saved.source, destination: saved.destination, fingerprint: saved.fingerprint };
  const ports = {
    inspect: (path: string) => files.observeFile(saved.rootId, path),
    moveExclusive: () => files.moveExclusive(saved.rootId, address),
    advance: (from: ItemState, to: ItemState) => advanceJournalItem(db, ids, from, to),
    async commitIndex() {
      let committed = false;
      await db.withExclusiveTransactionAsync(async (tx) => {
        const task = await tx.getFirstAsync(
          `SELECT id FROM operation_items
           WHERE operation_id = ? AND id = ? AND state = 'source_removed' AND verified = 1;`,
          ids.operation, ids.item,
        );
        if (!task) return;
        const parts = address.destination.split('/');
        const name = parts.pop();
        if (!name) return;
        let parentId: string | null = null;
        if (parts.length) {
          const parent = await tx.getFirstAsync<{ id: string }>(
            "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active';",
            saved.rootId, parts.join('/'),
          );
          if (!parent) return;
          parentId = parent.id;
        }
        const indexChange = await tx.runAsync(
          `UPDATE items SET parent_id = ?, name = ?, relative_path = ?
           WHERE id = ? AND root_id = ? AND relative_path = ? AND state = 'active' AND kind <> 'folder'
             AND NOT EXISTS (
               SELECT 1 FROM items WHERE root_id = ? AND relative_path = ? AND state = 'active'
             );`,
          parentId, name, address.destination, saved.itemId, saved.rootId, address.source,
          saved.rootId, address.destination,
        );
        if (indexChange.changes !== 1) return;
        await tx.runAsync(
          "UPDATE operation_items SET state = 'committed' WHERE operation_id = ? AND id = ?;",
          ids.operation, ids.item,
        );
        await tx.runAsync(
          `UPDATE operations SET updated_at = ?, state =
             CASE WHEN EXISTS (SELECT 1 FROM operation_items WHERE operation_id = ? AND state <> 'committed')
             THEN 'running' ELSE 'committed' END
           WHERE id = ?;`,
          Date.now(), ids.operation, ids.operation,
        );
        committed = true;
      });
      return committed;
    },
  };
  return saved.state === 'planned'
    ? executeMove(ports, address)
    : reconcileMove(ports, address, saved.state);
}
