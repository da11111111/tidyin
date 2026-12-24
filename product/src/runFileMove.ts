import type { SQLiteDatabase } from 'expo-sqlite';

import { reportDiagnostic } from './diagnostics.ts';
import { executeMove, reconcileMove, type FileObservation } from './moveRecovery.ts';
import { advanceJournalItem, cancelJournalMove, updateMoveOperationState, type ItemState } from './operationJournal.ts';
import { putSnapshotsBack, savedListsChanged, takeSnapshots } from './keptSnapshots.ts';
import { trashRetentionMs } from './trashPlan.ts';

type SavedMove = {
  rootId: string;
  itemId: string;
  kind: string;
  operationKind: 'move' | 'archive_retire' | 'trash';
  source: string;
  destination: string;
  fingerprint: string | null;
  state: 'planned' | 'running' | 'destination_verified' | 'source_removed' | 'needs_recovery' | 'committed' | 'cancelled';
};

type FilePort = {
  observeFile: (rootId: string, path: string) => Promise<FileObservation>;
  moveExclusive: (rootId: string, address: { source: string; destination: string; fingerprint: string }) => Promise<void>;
  trashUptimeMs?: () => number | null;
};

export async function runFileMove(
  db: Pick<SQLiteDatabase, 'withExclusiveTransactionAsync' | 'runAsync' | 'getFirstAsync'>,
  ids: { operation: string; item: string },
  files: FilePort,
): Promise<'blocked' | 'pending' | 'committed'> {
  const saved = await db.getFirstAsync<SavedMove>(
    `SELECT operation.root_id AS rootId, task.item_id AS itemId, indexed.kind AS kind, operation.kind AS operationKind,
      task.source_locator AS source, task.destination_locator AS destination,
      task.expected_fingerprint AS fingerprint, task.state AS state
     FROM operation_items AS task JOIN operations AS operation ON task.operation_id = operation.id
     JOIN items AS indexed ON task.item_id = indexed.id AND indexed.root_id = operation.root_id
     WHERE operation.id = ? AND task.id = ? AND operation.kind IN ('move', 'archive_retire', 'trash');`,
    ids.operation, ids.item,
  );
  if (!saved?.fingerprint) { reportDiagnostic('trash', 'moveNotRecorded'); return 'blocked'; }
  if (saved.operationKind === 'archive_retire' && saved.kind !== 'archive') return 'blocked';
  if (saved.state === 'committed') return 'committed';
  if (saved.state === 'cancelled') return 'blocked';
  const address = { source: saved.source, destination: saved.destination, fingerprint: saved.fingerprint };
  if (address.destination.startsWith(address.source + '/')) return 'blocked';
  const ports = {
    inspect: (path: string) => files.observeFile(saved.rootId, path),
    moveExclusive: () => files.moveExclusive(saved.rootId, address),
    advance: (from: ItemState, to: ItemState) => advanceJournalItem(db, ids, from, to),
    cancelUnchanged: (from: 'running' | 'needs_recovery') => cancelJournalMove(db, ids, from),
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
        if (saved.operationKind === 'move' && parts.length) {
          const parent = await tx.getFirstAsync<{ id: string }>(
            "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active';",
            saved.rootId, parts.join('/'),
          );
          if (!parent) return;
          parentId = parent.id;
        }
        const isTrashing = saved.operationKind !== 'move';
        const from = await tx.getFirstAsync<{ parent: string | null }>(
          'SELECT parent_id AS parent FROM items WHERE id = ?;', saved.itemId,
        );
        if (!from) return;
        const kept = await takeSnapshots(tx, saved.rootId, isTrashing ? [from.parent] : [from.parent, parentId],
          !isTrashing && saved.kind === 'folder' ? { from: address.source, to: address.destination } : undefined);
        const now = Date.now();
        const uptime = isTrashing ? files.trashUptimeMs?.() ?? null : null;
        const observedUptime = uptime !== null && Number.isFinite(uptime) && uptime >= 0 ? Math.floor(uptime) : null;
        const indexChange = isTrashing ? await tx.runAsync(
          `INSERT INTO trash (id, root_id, item_id, original_locator, trash_locator, fingerprint, deleted_at, expires_at,
                              observed_wall_ms, observed_uptime_ms, state)
           SELECT ?, root_id, id, relative_path, ?, provider_id, ?, ?, ?, ?, 'held'
           FROM items WHERE id = ? AND root_id = ? AND relative_path = ? AND provider_id = ? AND state = 'active';`,
          ids.item, address.destination, now, now + trashRetentionMs, observedUptime === null ? null : now, observedUptime,
          saved.itemId, saved.rootId, address.source, address.fingerprint,
        ) : await tx.runAsync(
          `UPDATE items SET parent_id = ?, display_name = CASE WHEN name = ? THEN display_name ELSE NULL END, name = ?, relative_path = ?
           WHERE id = ? AND root_id = ? AND relative_path = ? AND state = 'active'
             AND NOT EXISTS (
               SELECT 1 FROM items WHERE root_id = ? AND relative_path = ? AND state = 'active'
             );`,
          parentId, name, name, address.destination, saved.itemId, saved.rootId, address.source,
          saved.rootId, address.destination,
        );
        if (indexChange.changes !== 1) return;
        if (isTrashing) {
          await tx.runAsync(
            `WITH RECURSIVE subtree(id, state) AS (
               SELECT id, state FROM items WHERE id = ? AND root_id = ? AND state <> 'trashed'
               UNION
               SELECT child.id, child.state FROM subtree CROSS JOIN items AS child ON child.parent_id = subtree.id
               WHERE child.root_id = ? AND child.state <> 'trashed'
             )
             INSERT INTO trash_members (trash_id, item_id, previous_state) SELECT ?, id, state FROM subtree;`,
            saved.itemId, saved.rootId, saved.rootId, ids.item,
          );
          await tx.runAsync(
            "UPDATE items SET state = 'trashed' WHERE id IN (SELECT item_id FROM trash_members WHERE trash_id = ?);",
            ids.item,
          );
        } else if (saved.kind === 'folder') {
          const prefix = address.source + '/';
          const layout = await tx.getFirstAsync<{ invalid: number }>(
            `WITH RECURSIVE descendants(id) AS (
               SELECT id FROM items WHERE parent_id = ? AND root_id = ? AND state <> 'trashed'
               UNION
               SELECT child.id FROM descendants CROSS JOIN items AS child ON child.parent_id = descendants.id
               WHERE child.root_id = ? AND child.state <> 'trashed'
             )
             SELECT COUNT(*) AS invalid FROM items WHERE id IN (SELECT id FROM descendants)
             AND substr(relative_path, 1, length(?)) <> ?;`,
            saved.itemId, saved.rootId, saved.rootId, prefix, prefix,
          );
          if (!layout || layout.invalid) throw new Error('The indexed folder structure changed during the move');
          await tx.runAsync(
            `WITH RECURSIVE descendants(id) AS (
               SELECT id FROM items WHERE parent_id = ? AND root_id = ? AND state <> 'trashed'
               UNION
               SELECT child.id FROM descendants CROSS JOIN items AS child ON child.parent_id = descendants.id
               WHERE child.root_id = ? AND child.state <> 'trashed'
             )
             UPDATE items SET relative_path = ? || substr(relative_path, length(?) + 1)
             WHERE id IN (SELECT id FROM descendants);`,
            saved.itemId, saved.rootId, saved.rootId, address.destination, address.source,
          );
        }
        await tx.runAsync(
          "UPDATE operation_items SET state = 'committed' WHERE operation_id = ? AND id = ?;",
          ids.operation, ids.item,
        );
        await updateMoveOperationState(tx, ids.operation);
        await putSnapshotsBack(tx, saved.rootId, kept);
        committed = true;
      });
      if (committed) savedListsChanged(saved.rootId, [address.source, address.destination]
        .slice(0, saved.operationKind === 'move' ? 2 : 1).map((path) => path.split('/').slice(0, -1)));
      return committed;
    },
  };
  if (saved.state !== 'planned') return reconcileMove(ports, address, saved.state);
  const result = await executeMove(ports, address);
  if (result !== 'committed') reportDiagnostic('trash', result === 'blocked' ? 'moveBlocked' : 'movePending');
  if (result === 'blocked') await cancelJournalMove(db, ids, 'planned');
  return result;
}
