import type { SQLiteDatabase } from 'expo-sqlite';
import { newTrashOperationID, readPublicDirectory, verifiedTrashOwner } from './archiveDisposal';
import { executeMove, reconcileMove } from './moveRecovery';
import { advanceJournalItem, cancelJournalMove, type ItemState } from './operationJournal';
import { moveExclusive, observeFile, verifyTrashContents } from './rootFiles';
import { planRestoreName } from './trashPlan';
import { readTrashManifest } from './trashManifest';
import { removeFinishedTrashRecord } from './trashRecords';
import { removePurgedIndexItems } from './trashPurgeIndex';
import { goneFromBoth } from './goneFromBoth';
import { takeChangeTurn } from './fileTurns';
import { putSnapshotsBack, savedListsChanged, takeSnapshots } from './keptSnapshots';
import type { SavedRestore, TrashRow } from './trashTypes';

const restoring = new Set<string>();

export async function restoreTrash(db: SQLiteDatabase, rootId: string, entry: TrashRow, newParent?: readonly string[]) {
  // The original place is in the folder it was deleted from.
  if (entry.root_id !== rootId) return 'blocked';
  const owner = await verifiedTrashOwner(db, rootId, entry.trash_locator);
  const manifest = await readTrashManifest(db, rootId, entry.id, entry);
  if (!owner || !manifest || !await verifyTrashContents(rootId, entry.trash_locator, owner, manifest)) return 'blocked';
  const parent = newParent ?? entry.original_locator.split('/').slice(0, -1);
  const listing = await readPublicDirectory(db, parent);
  if (listing.status !== 'complete' || listing.rootId !== rootId) return newParent ? 'blocked' : 'choose_destination';
  if (listing.partial) return 'blocked';
  const name = planRestoreName(entry.name, entry.kind, listing.entries.map((item) => item.name));
  if (!name) return 'blocked';
  const ids = { operation: await newTrashOperationID(db), item: await newTrashOperationID(db) };
  const destination = [...parent, name].join('/');
  if (destination === entry.trash_locator || (await observeFile(rootId, destination)).state !== 'absent') return 'blocked';
  return takeChangeTurn(db, () => runRestore(db, rootId, entry, parent, destination, ids));
}

async function runRestore(db: SQLiteDatabase, rootId: string, entry: TrashRow, parent: readonly string[], destination: string,
  ids: { operation: string; item: string }) {
  restoring.add(ids.operation);
  try {
    let reserved = false;
    await db.withExclusiveTransactionAsync(async (tx) => {
      if (parent.length && !await tx.getFirstAsync(
        "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active';",
        rootId, parent.join('/'),
      )) return;
      const update = await tx.runAsync(
        `UPDATE trash SET state = 'restoring' WHERE root_id = ? AND id = ? AND state = 'held'
         AND item_id = ? AND trash_locator = ? AND fingerprint = ?;`,
        rootId, entry.id, entry.item_id, entry.trash_locator, entry.fingerprint,
      );
      if (update.changes !== 1) return;
      const now = Date.now();
      await tx.runAsync(
        "INSERT INTO operations (id, root_id, kind, state, created_at, updated_at) VALUES (?, ?, 'trash_restore', 'running', ?, ?);",
        ids.operation, rootId, now, now,
      );
      await tx.runAsync(
        `INSERT INTO operation_items (id, operation_id, "order", item_id, source_locator,
           destination_locator, temporary_locator, expected_fingerprint, state)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'planned');`,
        ids.item, ids.operation, entry.item_id, entry.trash_locator, destination, entry.id, entry.fingerprint,
      );
      reserved = true;
    });
    if (!reserved) return 'blocked';
    const task: SavedRestore = { operation: ids.operation, task: ids.item, trashId: entry.id, source: entry.trash_locator,
      destination, fingerprint: entry.fingerprint, state: 'planned' };
    const result = await settleRestore(db, rootId, task);
    if (result === 'blocked') {
      await releaseUnusedRestore(db, task);
    }
    return result;
  } finally {
    restoring.delete(ids.operation);
  }
}

async function releaseUnusedRestore(db: SQLiteDatabase, task: SavedRestore) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const changed = await tx.runAsync(
      "UPDATE operation_items SET state = 'cancelled' WHERE id = ? AND operation_id = ? AND state = 'planned';",
      task.task, task.operation,
    );
    if (changed.changes !== 1) return;
    await tx.runAsync("UPDATE trash SET state = 'held' WHERE id = ? AND state = 'restoring';", task.trashId);
    await tx.runAsync("UPDATE operations SET state = 'cancelled', updated_at = ? WHERE id = ?;", Date.now(), task.operation);
  });
}

async function closeGoneRestore(db: SQLiteDatabase, rootId: string, task: SavedRestore) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync("UPDATE operation_items SET state = 'cancelled', error_code = 'gone' WHERE id = ?;", task.task);
    await tx.runAsync("UPDATE operations SET state = 'cancelled', updated_at = ? WHERE id = ?;", Date.now(), task.operation);
    await removePurgedIndexItems(tx, task.trashId);
    await removeFinishedTrashRecord(tx, rootId, task.trashId, 'restoring');
  });
}

async function settleRestore(db: SQLiteDatabase, rootId: string, task: SavedRestore) {
  const ids = { operation: task.operation, item: task.task };
  const ports = {
    inspect: (path: string) => observeFile(rootId, path),
    moveExclusive: () => moveExclusive(rootId, task),
    advance: (from: ItemState, to: ItemState) => advanceJournalItem(db, ids, from, to),
    cancelUnchanged: (from: 'running' | 'needs_recovery') => cancelJournalMove(db, ids, from),
    async commitIndex() {
      let committed = false;
      await db.withExclusiveTransactionAsync(async (tx) => {
        const source = await tx.getFirstAsync<{ item_id: string; original_locator: string }>(
          `SELECT trash.item_id, trash.original_locator FROM trash JOIN operation_items AS step ON step.temporary_locator = trash.id
           WHERE trash.root_id = ? AND trash.id = ? AND trash.state = 'restoring'
             AND step.id = ? AND step.state = 'source_removed' AND step.verified = 1;`,
          rootId, task.trashId, task.task,
        );
        if (!source) return;
        const parts = task.destination.split('/');
        const name = parts.pop();
        const parent = parts.length ? await tx.getFirstAsync<{ id: string }>(
          "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active';",
          rootId, parts.join('/'),
        ) : null;
        if (!name || (parts.length && !parent)) return;
        const existing = await tx.getFirstAsync(
          "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND state = 'active' AND id <> ?;",
          rootId, task.destination, source.item_id,
        );
        if (existing) return;
        const kept = await takeSnapshots(tx, rootId, [parent?.id ?? null]);
        const updated = await tx.runAsync(
          `UPDATE items SET parent_id = ?, display_name = CASE WHEN name = ? THEN display_name ELSE NULL END,
             name = ?, relative_path = ?, state = 'active'
           WHERE id = ? AND root_id = ? AND state = 'trashed';`,
          parent?.id ?? null, name, name, task.destination, source.item_id, rootId,
        );
        if (updated.changes !== 1) return;
        const prefix = source.original_locator + '/';
        await tx.runAsync(
          `UPDATE items SET relative_path = ? || substr(relative_path, length(?) + 1),
             state = (SELECT previous_state FROM trash_members WHERE trash_id = ? AND item_id = items.id)
           WHERE root_id = ? AND state = 'trashed'
             AND substr(relative_path, 1, length(?)) = ?
             AND id IN (SELECT item_id FROM trash_members WHERE trash_id = ?);`,
          task.destination + '/', prefix, task.trashId, rootId, prefix, prefix, task.trashId,
        );
        await tx.runAsync("UPDATE operation_items SET state = 'committed' WHERE id = ?;", task.task);
        await tx.runAsync("UPDATE operations SET state = 'committed', updated_at = ? WHERE id = ?;", Date.now(), task.operation);
        await removeFinishedTrashRecord(tx, rootId, task.trashId, 'restoring');
        await putSnapshotsBack(tx, rootId, kept);
        committed = true;
      });
      if (committed) savedListsChanged(rootId, [task.destination.split('/').slice(0, -1)]);
      return committed;
    },
  };
  if (task.state === 'committed') return 'committed';
  return task.state === 'planned' ? executeMove(ports, task) : reconcileMove(ports, task, task.state);
}

export async function reconcileTrashRestores(db: SQLiteDatabase, rootId: string) {
  const tasks = await db.getAllAsync<SavedRestore>(
    `SELECT op.id AS operation, step.id AS task, step.temporary_locator AS trashId,
            step.source_locator AS source, step.destination_locator AS destination,
            step.expected_fingerprint AS fingerprint, step.state
     FROM operation_items step JOIN operations op ON op.id = step.operation_id
     WHERE op.root_id = ? AND op.kind = 'trash_restore'
       AND step.state IN ('planned', 'running', 'destination_verified', 'source_removed', 'needs_recovery');`, rootId,
  );
  let settled = true;
  for (const task of tasks) {
    if (restoring.has(task.operation)) { settled = false; continue; }
    if (task.state === 'planned') await releaseUnusedRestore(db, task);
    else if (await goneFromBoth(rootId, task.source, task.destination)) await closeGoneRestore(db, rootId, task);
    // One that cannot be judged stays out of the trash list; it does not stop the folder.
    else await settleRestore(db, rootId, task);
  }
  return settled;
}
