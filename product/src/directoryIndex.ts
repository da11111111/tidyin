import type { SQLiteDatabase } from 'expo-sqlite';

import { planDirectoryScan, type PreviousEntry, type ScannedEntry } from './scanPlan.ts';

type DirectoryScope = {
  rootId: string;
  parentId: string | null;
};

type IndexDatabase = Pick<SQLiteDatabase, 'withExclusiveTransactionAsync'>;
type IndexTransaction = Pick<SQLiteDatabase, 'getFirstAsync' | 'getAllAsync' | 'runAsync'>;

type IndexedChild = PreviousEntry & { relativePath: string };

type ScanResult =
  | { status: 'deferred'; reason: 'provider' | 'invalid_listing' | 'directory_rename' | 'scope_changed' }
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
  options: { createId: () => string; now: number },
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
    `SELECT id, name, kind, state, provider_id AS stableIdentity, relative_path AS relativePath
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
  for (const id of plan.missing) {
    await tx.runAsync(
      `WITH RECURSIVE subtree(id) AS (
         SELECT ?
         UNION
         SELECT child.id FROM items AS child JOIN subtree ON child.parent_id = subtree.id
         WHERE child.root_id = ? AND child.state <> 'trashed'
       )
       UPDATE items SET state = 'missing_pending' WHERE root_id = ? AND id IN (SELECT id FROM subtree);`,
      id, rootId, rootId,
    );
  }

  const oldPaths = new Map(previous.map(({ id, relativePath }) => [id, relativePath]));
  for (const { id, entry } of plan.unchanged) {
    // Release all moved paths first so a pair of renamed files can exchange names atomically.
    if (oldPaths.get(id) !== prefix + entry.name) {
      await tx.runAsync("UPDATE items SET state = 'missing_pending' WHERE root_id = ? AND id = ?;", rootId, id);
    }
  }
  for (const { id, entry } of plan.unchanged) {
    await tx.runAsync(
      `UPDATE items SET name = ?, relative_path = ?, state = 'active', scan_generation = ?,
           size_bytes = ?, modified_at = ?, display_name = ? WHERE root_id = ? AND id = ?;`,
      entry.name, prefix + entry.name, generation, entry.sizeBytes ?? null, entry.modifiedAt ?? null,
      entry.displayName ?? null, rootId, id,
    );
  }
  for (const entry of plan.discovered) {
    await tx.runAsync(
      `INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state,
                          scan_generation, size_bytes, modified_at, display_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?);`,
      options.createId(), rootId, parentId, entry.kind, entry.name,
      prefix + entry.name, entry.stableIdentity, options.now, generation, entry.sizeBytes ?? null, entry.modifiedAt ?? null,
      entry.displayName ?? null,
    );
  }
  return { status: 'applied', present: listing.entries.length, added: plan.discovered.length, missing: plan.missing.length };
}
