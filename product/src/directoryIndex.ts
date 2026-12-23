import type { SQLiteDatabase } from 'expo-sqlite';

import { planDirectoryScan, type PreviousEntry, type ScannedEntry } from './scanPlan.ts';

type DirectoryScope = {
  rootId: string;
  parentId: string | null;
};

type IndexDatabase = Pick<SQLiteDatabase, 'withExclusiveTransactionAsync'>;
type IndexTransaction = Pick<SQLiteDatabase, 'getFirstAsync' | 'getAllAsync' | 'runAsync'>;

type IndexedChild = PreviousEntry & { relativePath: string };

// Keep each statement below SQLite's conservative 999-parameter limit.
function* chunks<T>(values: readonly T[], size: number): Generator<readonly T[]> {
  for (let start = 0; start < values.length; start += size) yield values.slice(start, start + size);
}

type ScanResult =
  | { status: 'deferred'; reason: 'provider' | 'invalid_listing' | 'scope_changed' }
  | { status: 'applied'; present: number; added: number; missing: number };

/**
 * Update a single directory after a complete listing. A caller must serialize
 * scans and file mutations for this root. This updates SQLite only.
 */
export async function applyDirectoryScan(
  db: IndexDatabase,
  scope: DirectoryScope,
  listing: { entries: readonly ScannedEntry[]; complete: boolean },
  options: { createId: () => string; now: number },
): Promise<ScanResult> {
  let result: ScanResult = { status: 'deferred', reason: 'scope_changed' };
  await db.withExclusiveTransactionAsync(async (tx) => {
    result = await applyDirectoryScanInTransaction(tx, scope, listing, options);
  });
  return result;
}

/** Allows the root registration and directory index to commit together. */
export async function applyDirectoryScanInTransaction(
  tx: IndexTransaction,
  scope: DirectoryScope,
  listing: { entries: readonly ScannedEntry[]; complete: boolean },
  options: { createId: () => string; createIds?: (count: number) => Promise<string[]>; now: number },
): Promise<ScanResult> {
  if (!listing.complete) return { status: 'deferred', reason: 'provider' };
  const { rootId, parentId } = scope;
  const root = await tx.getFirstAsync<{ id: string }>(
    "SELECT id FROM roots WHERE id = ? AND access_state = 'accessible';",
    rootId,
  );
  if (!root) return { status: 'deferred', reason: 'scope_changed' };
  let prefix = '';
  if (parentId !== null) {
    const parent = await tx.getFirstAsync<{ relative_path: string }>(
      "SELECT relative_path FROM items WHERE root_id = ? AND id = ? AND kind = 'folder' AND state = 'active';",
      rootId, parentId,
    );
    if (!parent) return { status: 'deferred', reason: 'scope_changed' };
    prefix = parent.relative_path + '/';
  }

  const previous = await tx.getAllAsync<IndexedChild>(
    `SELECT id, name, kind, state, provider_id AS stableIdentity, relative_path AS relativePath,
            size_bytes AS sizeBytes, modified_at AS modifiedAt, display_name AS displayName
     FROM items WHERE root_id = ? AND parent_id IS ? AND state <> 'trashed';`,
    rootId, parentId,
  );
  const plan = planDirectoryScan(previous, listing.entries, true);
  if (plan.status === 'incomplete') {
    return { status: 'deferred', reason: plan.reason };
  }
  const current = await tx.getFirstAsync<{ generation: number }>(
    'SELECT COALESCE(MAX(scan_generation), 0) AS generation FROM items WHERE root_id = ? AND parent_id IS ?;',
    rootId, parentId,
  );
  const generation = (current?.generation ?? 0) + 1;

  // Preserve old rows and ownership. Release their active paths before inserting replacements.
  for (const ids of chunks(plan.missing, 200)) {
    await tx.runAsync(
      `WITH RECURSIVE subtree(id) AS (
         SELECT id FROM items WHERE root_id = ? AND id IN (${ids.map(() => '?').join(',')})
         UNION
         SELECT child.id FROM subtree CROSS JOIN items AS child ON child.parent_id = subtree.id
         WHERE child.root_id = ? AND child.state <> 'trashed'
       )
       UPDATE items SET state = 'missing_pending' WHERE root_id = ? AND id IN (SELECT id FROM subtree);`,
      rootId, ...ids, rootId, rootId,
    );
  }

  const oldPaths = new Map(previous.map(({ id, relativePath }) => [id, relativePath]));
  const moved = plan.unchanged.filter(({ id, entry }) => oldPaths.get(id) !== prefix + entry.name);
  // Release every moved path before restoring any of them, including swaps.
  for (const group of chunks(moved, 200)) {
    await tx.runAsync(`UPDATE items SET state = 'missing_pending' WHERE root_id = ? AND id IN (${group.map(() => '?').join(',')});`,
      rootId, ...group.map(({ id }) => id));
  }
  const oldById = new Map(previous.map((entry) => [entry.id, entry]));
  // A renamed folder takes its contents along. They wait under a path no name can
  // have, so that folders swapping names never meet.
  const renamed = moved.filter(({ id, entry }) => entry.kind === 'folder' && oldById.get(id)!.name !== entry.name);
  for (const { id } of renamed) {
    await tx.runAsync(
      `WITH RECURSIVE below(id) AS (
         SELECT id FROM items WHERE root_id = ? AND parent_id = ? AND state <> 'trashed'
         UNION
         SELECT child.id FROM below CROSS JOIN items AS child ON child.parent_id = below.id
         WHERE child.root_id = ? AND child.state <> 'trashed'
       )
       UPDATE items SET relative_path = ? || substr(relative_path, length(?) + 1) WHERE id IN (SELECT id FROM below);`,
      rootId, id, rootId, `/${id}`, oldPaths.get(id)!,
    );
  }
  for (const { id, entry } of renamed) {
    await tx.runAsync(
      `UPDATE items SET relative_path = ? || substr(relative_path, length(?) + 1)
       WHERE root_id = ? AND substr(relative_path, 1, length(?)) = ?;`,
      prefix + entry.name, `/${id}`, rootId, `/${id}/`, `/${id}/`,
    );
  }
  const changed = plan.unchanged.filter(({ id, entry }) => {
    const old = oldById.get(id);
    return !old || old.state !== 'active' || old.relativePath !== prefix + entry.name
      || old.name !== entry.name || (old.sizeBytes ?? null) !== (entry.sizeBytes ?? null)
      || (old.modifiedAt ?? null) !== (entry.modifiedAt ?? null)
      || (old.displayName ?? null) !== (entry.displayName ?? null);
  });
  for (const group of chunks(changed, 100)) {
    await tx.runAsync(
      `WITH changes(id, name, path, size, modified, display) AS (VALUES ${group.map(() => '(?,?,?,?,?,?)').join(',')})
       UPDATE items SET (name, relative_path, state, scan_generation, size_bytes, modified_at, display_name) =
         (SELECT name, path, 'active', ?, size, modified, display FROM changes WHERE changes.id = items.id)
       WHERE root_id = ? AND id IN (SELECT id FROM changes);`,
      ...group.flatMap(({ id, entry }) => [id, entry.name, prefix + entry.name, entry.sizeBytes ?? null,
        entry.modifiedAt ?? null, entry.displayName ?? null]), generation, rootId,
    );
  }
  const ids = options.createIds ? await options.createIds(plan.discovered.length)
    : plan.discovered.map(() => options.createId());
  if (ids.length !== plan.discovered.length) throw new Error('Unable to create index identifiers');
  let offset = 0;
  for (const group of chunks(plan.discovered, 70)) {
    await tx.runAsync(
      `INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state,
                          scan_generation, size_bytes, modified_at, display_name)
       VALUES ${group.map(() => "(?,?,?,?,?,?,?,?,'active',?,?,?,?)").join(',')};`,
      ...group.flatMap((entry) => [ids[offset++], rootId, parentId, entry.kind, entry.name,
        prefix + entry.name, entry.stableIdentity, options.now, generation, entry.sizeBytes ?? null,
        entry.modifiedAt ?? null, entry.displayName ?? null]),
    );
  }
  return { status: 'applied', present: listing.entries.length, added: plan.discovered.length, missing: plan.missing.length };
}
