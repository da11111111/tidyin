import type { SQLiteDatabase } from 'expo-sqlite';
import { reportDiagnostic, reportException } from './diagnostics.ts';
import { verifiedTrashOwner } from './archiveDisposal';
import { purgeTrash } from './rootFiles';
import { processExpiredTrash, trashRetentionMs } from './trashPlan';
import { readTrashManifest } from './trashManifest';
import { refreshRetentionClock } from './trashRetention';
import type { TrashRow } from './trashTypes';

const purging = new Set<string>();

export async function purgeTrashEntry(db: SQLiteDatabase, rootId: string, id: string, manual = false) {
  if (purging.has(id)) return false;
  purging.add(id);
  let stage = 'inspect';
  try {
    const entry = await db.getFirstAsync<Pick<TrashRow, 'trash_locator' | 'original_locator' | 'fingerprint' | 'state'>>(
      `SELECT trash_locator, original_locator, fingerprint, state FROM trash
       WHERE root_id = ? AND id = ? AND (state = 'purge_pending'
         OR (state = 'held' AND (? = 1 OR elapsed_ms >= ?)));`,
      rootId, id, Number(manual), trashRetentionMs,
    );
    if (!entry) return false;
    const owner = await verifiedTrashOwner(db, rootId, entry.trash_locator);
    const manifest = await readTrashManifest(db, rootId, id, entry);
    if (!owner || !manifest) {
      reportDiagnostic('purgeTrash', 'verifyOwner');
      return false;
    }
    stage = 'reserve';
    const reserved = await db.runAsync(
      `UPDATE trash SET state = 'purge_pending' WHERE root_id = ? AND id = ?
       AND (state = 'purge_pending' OR (state = 'held' AND (? = 1 OR elapsed_ms >= ?)));`,
      rootId, id, Number(manual), trashRetentionMs,
    );
    if (reserved.changes !== 1) return false;
    stage = 'remove';
    const outcome = await purgeTrash(rootId, entry.trash_locator, owner, manifest);
    if (outcome === 'unchanged' && entry.state === 'held') {
      await db.runAsync("UPDATE trash SET state = 'held' WHERE id = ? AND root_id = ? AND state = 'purge_pending';", id, rootId);
    }
    if (outcome !== 'removed') {
      reportDiagnostic('purgeTrash', outcome === 'pending' ? 'removePending' : 'removeUnchanged');
      return false;
    }
    stage = 'commit';
    await db.withExclusiveTransactionAsync(async (tx) => {
      const kept = await tx.getFirstAsync(
        "SELECT id FROM trash WHERE id = ? AND root_id = ? AND state = 'purge_pending';", id, rootId,
      );
      if (!kept) return;
      await tx.runAsync(
        `UPDATE operation_items SET item_id = NULL WHERE item_id IN (SELECT item_id FROM trash_members WHERE trash_id = ?);`, id,
      );
      await tx.runAsync(
        `UPDATE items SET parent_id = NULL WHERE state = 'trashed'
         AND parent_id IN (SELECT item_id FROM trash_members WHERE trash_id = ?)
         AND id NOT IN (SELECT item_id FROM trash_members WHERE trash_id = ?);`, id, id,
      );
      await tx.runAsync(
        "DELETE FROM items WHERE state = 'trashed' AND id IN (SELECT item_id FROM trash_members WHERE trash_id = ?);", id,
      );
      await tx.runAsync("UPDATE trash SET state = 'purged' WHERE id = ? AND root_id = ?;", id, rootId);
    });
    return true;
  } catch (error) {
    reportException('purgeTrash', stage, error);
    // The reserved entry remains pending if the provider or database failed.
    return false;
  } finally {
    purging.delete(id);
  }
}

export async function purgeExpiredTrash(db: SQLiteDatabase, rootId: string, shouldContinue = () => true) {
  await refreshRetentionClock(db, rootId);
  const expired = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM trash WHERE root_id = ? AND
       ((state = 'held' AND elapsed_ms >= ?) OR state = 'purge_pending') ORDER BY deleted_at, id;`,
    rootId, trashRetentionMs,
  );
  return processExpiredTrash(expired, shouldContinue, (id) => purgeTrashEntry(db, rootId, id));
}
