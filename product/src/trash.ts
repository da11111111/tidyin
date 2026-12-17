import type { SQLiteDatabase } from 'expo-sqlite';
import { reportDiagnostic, reportException } from './diagnostics.ts';

import { moveToOwnedTrash, newTrashOperationID, readPublicDirectory, verifiedTrashOwner } from './archiveDisposal';
import { indexListing } from './libraryIndex';
import { executeMove, reconcileMove } from './moveRecovery';
import { advanceJournalItem, type ItemState } from './operationJournal';
import { moveExclusive, observeFile, purgeTrash, trashUptimeMs, verifyTrashContents } from './rootFiles';
import { planRestoreName, planTrashSelection, processExpiredTrash, retainedElapsed, trashRetentionMs } from './trashPlan';

export async function trashSelected(db: SQLiteDatabase, selection: Parameters<typeof planTrashSelection>[0]) {
  const plan = planTrashSelection(selection);
  if (!plan) return 'blocked';
  const candidates = [];
  for (const selected of plan.items) {
    const row = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM items WHERE root_id = ? AND relative_path = ?
       AND provider_id = ? AND kind = ? AND state = 'active';`,
      plan.rootId, selected.originalPath, selected.expectedIdentity, selected.kind,
    );
    if (!row) return 'blocked';
    if (selected.kind === 'folder' && !await indexTrashFolder(db, plan.rootId, [...selected.path, selected.name])) return 'blocked';
    candidates.push({
      id: row.id, selection: selected,
      source: { path: selected.originalPath, fingerprint: selected.expectedIdentity },
    });
  }
  return await moveToOwnedTrash(db, plan.rootId, candidates, 'trash') ? 'committed' : 'pending';
}

async function indexTrashFolder(db: SQLiteDatabase, rootId: string, folder: string[]) {
  const folders = [folder];
  const known = new Set<string>();
  while (folders.length) {
    const path = folders.pop()!;
    const listed = await readPublicDirectory(db, path);
    if (listed.status !== 'complete' || listed.rootId !== rootId || !await indexListing(db, listed, path)) return false;
    for (const child of listed.entries) {
      if (child.kind !== 'folder') continue;
      if (!child.stableIdentity || known.has(child.stableIdentity)) return false;
      known.add(child.stableIdentity);
      folders.push([...path, child.name]);
    }
  }
  return true;
}

export type TrashRow = {
  id: string;
  item_id: string;
  name: string;
  kind: 'folder' | 'photo' | 'video' | 'archive' | 'other';
  original_locator: string;
  trash_locator: string;
  fingerprint: string;
  expires_at: number;
  elapsed_ms: number;
  state: 'held' | 'purge_pending';
};

export function listTrash(db: SQLiteDatabase, root: string) {
  return db.getAllAsync<TrashRow>(
    `SELECT trash.id, trash.item_id, items.name, items.kind, original_locator,
            trash_locator, trash.fingerprint, expires_at, elapsed_ms, trash.state
     FROM trash JOIN items ON items.id = trash.item_id AND items.root_id = trash.root_id
     WHERE trash.root_id = ? AND trash.state IN ('held', 'purge_pending') AND items.state = 'trashed'
     ORDER BY deleted_at DESC, trash.id;`,
    root,
  );
}

export async function refreshRetentionClock(db: SQLiteDatabase, rootId: string) {
  const uptime = trashUptimeMs();
  if (uptime === null || !Number.isFinite(uptime)) return;
  const now = { wallMs: Date.now(), uptimeMs: Math.floor(uptime) };
  await db.withExclusiveTransactionAsync(async (tx) => {
    const items = await tx.getAllAsync<{ id: string; elapsed_ms: number; observed_wall_ms: number | null; observed_uptime_ms: number | null }>(
      `SELECT id, elapsed_ms, observed_wall_ms, observed_uptime_ms FROM trash
       WHERE root_id = ? AND state = 'held' AND elapsed_ms < ?;`, rootId, trashRetentionMs,
    );
    for (const item of items) {
      const delta = item.observed_wall_ms === null || item.observed_uptime_ms === null ? 0 : retainedElapsed({
        wallMs: item.observed_wall_ms, uptimeMs: item.observed_uptime_ms,
      }, now);
      await tx.runAsync(
        `UPDATE trash SET elapsed_ms = ?, observed_wall_ms = ?, observed_uptime_ms = ?
         WHERE root_id = ? AND id = ? AND state = 'held';`,
        Math.min(trashRetentionMs, item.elapsed_ms + delta), now.wallMs, now.uptimeMs, rootId, item.id,
      );
    }
  });
}

type SavedRestore = {
  operation: string; task: string; trashId: string; source: string; destination: string; fingerprint: string;
  state: ItemState;
};
const restoring = new Set<string>();

export async function restoreTrash(db: SQLiteDatabase, rootId: string, entry: TrashRow, newParent?: readonly string[]) {
  const owner = await verifiedTrashOwner(db, rootId, entry.trash_locator);
  const manifest = await readTrashManifest(db, rootId, entry.id, entry);
  if (!owner || !manifest || !await verifyTrashContents(rootId, entry.trash_locator, owner, manifest)) return 'blocked';
  const parent = newParent ?? entry.original_locator.split('/').slice(0, -1);
  const listing = await readPublicDirectory(db, parent);
  if (listing.status !== 'complete' || listing.rootId !== rootId) return newParent ? 'blocked' : 'choose_destination';
  const name = planRestoreName(entry.name, entry.kind, listing.entries.map((item) => item.name));
  if (!name) return 'blocked';
  const ids = { operation: await newTrashOperationID(db), item: await newTrashOperationID(db) };
  const destination = [...parent, name].join('/');
  if (destination === entry.trash_locator || (await observeFile(rootId, destination)).state !== 'absent') return 'blocked';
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

async function settleRestore(db: SQLiteDatabase, rootId: string, task: SavedRestore) {
  const ids = { operation: task.operation, item: task.task };
  const ports = {
    inspect: (path: string) => observeFile(rootId, path),
    moveExclusive: () => moveExclusive(rootId, task),
    advance: (from: ItemState, to: ItemState) => advanceJournalItem(db, ids, from, to),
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
        const updated = await tx.runAsync(
          `UPDATE items SET parent_id = ?, name = ?, relative_path = ?, state = 'active'
           WHERE id = ? AND root_id = ? AND state = 'trashed';`,
          parent?.id ?? null, name, task.destination, source.item_id, rootId,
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
        await tx.runAsync("UPDATE trash SET state = 'restored' WHERE id = ?;", task.trashId);
        await tx.runAsync("UPDATE operation_items SET state = 'committed' WHERE id = ?;", task.task);
        await tx.runAsync("UPDATE operations SET state = 'committed', updated_at = ? WHERE id = ?;", Date.now(), task.operation);
        committed = true;
      });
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
    else if (await settleRestore(db, rootId, task) !== 'committed') settled = false;
  }
  return settled;
}

const purging = new Set<string>();

async function readTrashManifest(
  db: SQLiteDatabase, rootId: string, id: string,
  entry: Pick<TrashRow, 'trash_locator' | 'original_locator' | 'fingerprint'>,
) {
  const leaf = entry.trash_locator.split('/').at(-1);
  if (!leaf) return null;
  const members = await db.getAllAsync<{ relative_path: string; provider_id: string | null }>(
    `SELECT item.relative_path, item.provider_id FROM trash_members AS membership
     JOIN items AS item ON item.id = membership.item_id
     WHERE membership.trash_id = ? AND item.root_id = ? AND item.state = 'trashed'
       AND membership.previous_state = 'active';`, id, rootId,
  );
  const manifest: Record<string, string> = {};
  for (const member of members) {
    if (!member.provider_id) return null;
    if (member.relative_path === entry.original_locator) manifest[leaf] = member.provider_id;
    else if (member.relative_path.startsWith(entry.original_locator + '/')) {
      manifest[leaf + member.relative_path.slice(entry.original_locator.length)] = member.provider_id;
    } else return null;
  }
  return manifest[leaf] === entry.fingerprint ? manifest : null;
}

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
