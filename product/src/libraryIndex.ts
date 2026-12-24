import type { SQLiteDatabase } from 'expo-sqlite';
import { adoptRenumberedIdentity } from './fileIdentity.ts';
import { reportException, reportDiagnostic } from './diagnostics.ts';

import { recordDirectoryListing } from './directoryRegistration';
import { invalidateDirectoryListing } from './directorySnapshot';
import { takeChangeTurn } from './fileTurns';
import { putSnapshotsBack, savedListsChanged, takeSnapshots } from './keptSnapshots';
import { buildMoveTargets, type MoveSelection } from './moveSelection';
import { freeImportName } from './importName';
import { closeGoneMove, recordMovePlan } from './operationJournal';
import { createFolder, moveExclusive, observeFile, trashUptimeMs, type DirectoryListing } from './rootFiles';
import { runFileMove } from './runFileMove';
import { isReservedTrashPath } from './trashPaths';
import { goneFromBoth } from './goneFromBoth';

type CompleteListing = Extract<DirectoryListing, { status: 'complete' }>;

export async function checkInterruptedMoves(db: SQLiteDatabase, rootId: string): Promise<boolean> {
  const pending = await db.getAllAsync<{ operation: string; item: string; source: string; destination: string }>(
    `SELECT operation.id AS operation, task.id AS item, task.source_locator AS source,
       task.destination_locator AS destination FROM operation_items AS task
     JOIN operations AS operation ON operation.id = task.operation_id
     WHERE operation.root_id = ? AND operation.kind IN ('move', 'archive_retire', 'trash')
        AND task.state IN ('running', 'destination_verified', 'source_removed', 'needs_recovery')
     ORDER BY operation.created_at, task."order";`,
    rootId,
  );
  // A record that cannot be judged stays open and holds back only its own files (recordMovePlan),
  // so it never stops the rest of the folder.
  for (const entry of pending) {
    if (await goneFromBoth(rootId, entry.source, entry.destination)) await closeGoneMove(db, entry);
    else await runFileMove(db, entry, { observeFile, moveExclusive, trashUptimeMs });
  }
  return true;
}

async function id(db: SQLiteDatabase): Promise<string> {
  const result = await db.getFirstAsync<{ id: string }>('SELECT lower(hex(randomblob(16))) AS id;');
  if (!result) throw new Error('Unable to create an index identifier');
  return result.id;
}

function validName(name: string): boolean {
  return !!name && name !== '.' && name !== '..' && !/[\/\u0000]/.test(name);
}

export async function createIndexedFolder(
  db: SQLiteDatabase,
  rootId: string,
  path: readonly string[],
  name: string,
): Promise<'committed' | 'blocked' | 'pending'> {
  if (!validName(name) || isReservedTrashPath([...path, name])) return 'blocked';
  // A folder read before this one was made must not be saved after it, without it.
  return takeChangeTurn(db, () => makeFolder(db, rootId, path, name));
}

async function makeFolder(db: SQLiteDatabase, rootId: string, path: readonly string[], name: string) {
  const destination = [...path, name].join('/');
  if ((await observeFile(rootId, destination)).state !== 'absent') return 'blocked';
  const operation = await id(db);
  const item = await id(db);
  const startedAt = Date.now();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const root = await tx.getFirstAsync("SELECT id FROM roots WHERE id = ? AND access_state = 'accessible';", rootId);
    if (!root) throw new Error('The selected root is unavailable');
    await tx.runAsync(
      `INSERT INTO operations (id, root_id, kind, state, created_at, updated_at)
       VALUES (?, ?, 'create_folder', 'running', ?, ?);`,
      operation, rootId, startedAt, startedAt,
    );
    await tx.runAsync(
      `INSERT INTO operation_items (id, operation_id, "order", source_locator, destination_locator, state)
       VALUES (?, ?, 1, '', ?, 'running');`,
      item, operation, destination,
    );
  });
  let identity: string | null = null;
  try {
    await createFolder(rootId, destination);
    const evidence = await observeFile(rootId, destination);
    if (evidence.state === 'present' && evidence.fingerprint?.startsWith('folder:')) identity = evidence.fingerprint;
  } catch (error) {
    reportException('createIndexedFolder', 'createOrInspect', error);
    // A provider may have created the directory before returning an error.
    // Existence alone cannot establish ownership, so leave the operation pending.
  }
  const verified = identity !== null;
  const state = verified ? 'committed' : 'needs_recovery';
  // The folder may be there all the same, so what was saved no longer counts.
  if (!identity) await invalidateDirectoryListing(db, rootId, path);
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync('UPDATE operation_items SET state = ?, verified = ?, error_code = ? WHERE id = ?;',
      state, Number(verified), verified ? null : 'unavailable', item);
    await tx.runAsync('UPDATE operations SET state = ?, updated_at = ? WHERE id = ?;', state, Date.now(), operation);
    if (identity) await addFolderRow(tx, rootId, path, name, { id: item, identity });
  });
  savedListsChanged(rootId, [path]);
  return verified ? 'committed' : 'pending';
}

/** Adds the folder to the saved list it belongs in. Without a saved list there is nothing to add it to:
 * the next visit reads the folder. */
async function addFolderRow(tx: Pick<SQLiteDatabase, 'getFirstAsync' | 'getAllAsync' | 'runAsync'>, rootId: string,
  path: readonly string[], name: string, folder: { id: string; identity: string }) {
  const parent = await tx.getFirstAsync<{ id: string | null }>(
    `SELECT saved.parent_id AS id FROM directory_snapshots AS saved WHERE saved.root_id = ? AND saved.path = ?
       AND NOT EXISTS (SELECT 1 FROM items WHERE root_id = saved.root_id AND relative_path = ? AND state = 'active');`,
    rootId, path.join('/'), [...path, name].join('/'),
  );
  if (!parent) return;
  const kept = await takeSnapshots(tx, rootId, [parent.id]);
  await tx.runAsync(
    `INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
     SELECT ?, ?, ?, 'folder', ?, ?, ?, ?, 'active', COALESCE(MAX(scan_generation), 0) FROM items
     WHERE root_id = ? AND parent_id IS ?;`,
    folder.id, rootId, parent.id, name, [...path, name].join('/'), folder.identity, Date.now(), rootId, parent.id,
  );
  await putSnapshotsBack(tx, rootId, kept);
}

export async function indexListing(
  db: SQLiteDatabase,
  listing: CompleteListing,
  path: readonly string[],
  signal?: AbortSignal,
  expectedDirectoryIdentity?: string,
  requireMissingSnapshot = false,
  expectedIndexRevision?: string,
): Promise<boolean> {
  if (listing.partial) return false;
  return recordDirectoryListing(db, listing, path, signal, expectedDirectoryIdentity, requireMissingSnapshot, expectedIndexRevision);
}

export async function addIndexedDates(
  db: SQLiteDatabase, listing: CompleteListing, path: readonly string[],
): Promise<CompleteListing> {
  const rows = await db.getAllAsync<{ name: string; added_at: number }>(
    `SELECT name, added_at FROM items WHERE root_id = ? AND state = 'active'
       AND parent_id IS (
         SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active'
       ) AND (? = '' OR parent_id IS NOT NULL);`,
    listing.rootId, listing.rootId, path.join('/'), path.join('/'),
  );
  const dates = new Map(rows.map(({ name, added_at }) => [name, added_at]));
  return { ...listing, entries: listing.entries.map((entry) => ({ ...entry, addedAt: dates.get(entry.name) ?? null })) };
}

/** Why a move was not made, as a fixed word only. */
const refused = (stage: string) => reportDiagnostic('fileMove', stage, 'error');

export async function moveIndexedFiles(
  db: SQLiteDatabase,
  selected: readonly MoveSelection[],
  destinationPath: readonly string[],
  nextName?: string,
): Promise<{ committed: number; blocked: number; pending: boolean }> {
  const targets = buildMoveTargets(selected, destinationPath, nextName);
  if (!targets) { refused('blockedTarget'); return { committed: 0, blocked: selected.length, pending: false }; }
  if (targets.some(({ source, destination }) => isReservedTrashPath(source.split('/'))
    || isReservedTrashPath(destination.split('/')))) {
    refused('blockedTarget');
    return { committed: 0, blocked: selected.length, pending: false };
  }
  const rootId = selected[0].rootId;
  if (destinationPath.length) {
    const parent = await db.getFirstAsync<{ id: string }>(
      "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active';",
      rootId, destinationPath.join('/'),
    );
    if (!parent) { refused('blockedParent'); return { committed: 0, blocked: selected.length, pending: false }; }
  }
  const items = [];
  let blocked = 0;
  const taken = new Set<string>();
  for (const { source, destination, expectedIdentity } of targets) {
    const indexed = await db.getFirstAsync<{ id: string; provider_id: string | null }>(
      "SELECT id, provider_id FROM items WHERE root_id = ? AND relative_path = ? AND state = 'active';",
      rootId, source,
    );
    if (!indexed?.provider_id || indexed.provider_id !== expectedIdentity) {
      refused('blockedIndex');
      blocked++;
      continue;
    }
    const identity = await adoptRenumberedIdentity(db, rootId, source, expectedIdentity, () => observeFile(rootId, source));
    const before = await observeFile(rootId, source);
    // Moving onto a taken name adds a number. A rename is the name the user typed, so it does not.
    let to = destination;
    if (nextName === undefined) {
      const free = await freeImportName(destination.slice(destination.lastIndexOf('/') + 1), async (candidate) => {
        const path = [...destinationPath, candidate].join('/');
        return taken.has(path.toLowerCase()) ? 'present' : (await observeFile(rootId, path)).state;
      }, identity.startsWith('folder:'));
      if (free) to = [...destinationPath, free].join('/');
    }
    const target = await observeFile(rootId, to);
    if (before.state !== 'present' || before.fingerprint !== identity || target.state !== 'absent') {
      if (before.state !== 'present') refused('blockedSource');
      else if (before.fingerprint !== identity) refused('blockedIdentity');
      else refused('blockedExists');
      blocked++;
      continue;
    }
    taken.add(to.toLowerCase());
    items.push({ id: await id(db), itemId: indexed.id, source, destination: to, fingerprint: identity });
  }
  if (!items.length) return { committed: 0, blocked, pending: false };
  const operation = await id(db);
  await recordMovePlan(db, { id: operation, rootId, items, now: Date.now() });

  let committed = 0;
  let pending = false;
  for (const [index, item] of items.entries()) {
    const result = await takeChangeTurn(db, () =>
      runFileMove(db, { operation, item: item.id }, { observeFile, moveExclusive, trashUptimeMs }));
    if (result === 'committed') committed++;
    if (result === 'blocked') { refused('blockedRun'); blocked++; }
    if (result === 'pending') {
      refused('pendingRun');
      // Further writes wait for reconciliation. Remaining entries were journaled but not started.
      blocked += items.length - index - 1;
      pending = true;
      break;
    }
  }
  return { committed, blocked, pending };
}
