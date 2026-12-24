import type { SQLiteDatabase } from 'expo-sqlite';
import { reportDiagnostic, reportException } from './diagnostics.ts';
import { verifiedTrashOwner } from './archiveDisposal';
import { purgeTrash } from './rootFiles';
import { processExpiredTrash, trashRetentionMs } from './trashPlan';
import { readTrashManifest } from './trashManifest';
import { putSnapshotsBack, takeSnapshots } from './keptSnapshots';
import { refreshRetentionClock } from './trashRetention';
import { removeFinishedTrashRecord } from './trashRecords';
import { removePurgedIndexItems } from './trashPurgeIndex';
import type { TrashRow } from './trashTypes';

const purging = new Set<string>();

/** `rootId` is the folder the entry was deleted from; `selected` is the one chosen now,
 * which the device needs and which differs only for the app's own trash. */
export async function purgeTrashEntry(db: SQLiteDatabase, rootId: string, id: string, manual = false, selected = rootId) {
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
    const owner = await verifiedTrashOwner(db, selected, entry.trash_locator);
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
    const outcome = await purgeTrash(selected, entry.trash_locator, owner, manifest);
    if (outcome === 'unchanged' && entry.state === 'held') {
      await db.runAsync("UPDATE trash SET state = 'held' WHERE id = ? AND root_id = ? AND state = 'purge_pending';", id, rootId);
    }
    if (outcome !== 'removed') {
      reportDiagnostic('purgeTrash', outcome === 'pending' ? 'removePending' : 'removeUnchanged');
      return false;
    }
    stage = 'commit';
    await db.withExclusiveTransactionAsync(async (tx) => {
      const held = await tx.getFirstAsync<{ parent: string | null }>(
        `SELECT items.parent_id AS parent FROM trash LEFT JOIN items ON items.id = trash.item_id
         WHERE trash.id = ? AND trash.root_id = ? AND trash.state = 'purge_pending';`, id, rootId,
      );
      if (!held) return;
      // What goes was in no list any more.
      const kept = await takeSnapshots(tx, rootId, [held.parent]);
      await removePurgedIndexItems(tx, id);
      await removeFinishedTrashRecord(tx, rootId, id, 'purge_pending');
      await putSnapshotsBack(tx, rootId, kept);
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
  const expired = await db.getAllAsync<{ id: string; root_id: string }>(
    `SELECT id, root_id FROM trash WHERE (root_id = ? OR trash_locator LIKE '.tidyin-apptrash-%') AND
       ((state = 'held' AND elapsed_ms >= ?) OR state = 'purge_pending') ORDER BY deleted_at, id;`,
    rootId, trashRetentionMs,
  );
  const owners = new Map(expired.map((entry) => [entry.id, entry.root_id]));
  return processExpiredTrash(expired, shouldContinue,
    (id) => purgeTrashEntry(db, owners.get(id) ?? rootId, id, false, rootId));
}
