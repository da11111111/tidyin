import type { SQLiteDatabase } from 'expo-sqlite';

import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import { clearPartialDirectories } from './partialDirectoryCache.ts';
import { refreshPreviewCache, invalidateDirectoryPreviews } from './previewCache.ts';
import { isReservedTrashPath } from './trashPaths.ts';

type Snapshot = { parent_id: string | null; label: string; directory_label: string | null; identity: string | null };
type SnapshotDB = Pick<SQLiteDatabase, 'withExclusiveTransactionAsync'>;

/** Read only completed snapshots. The caller must validate the current root
 * and access before exposing these rows or permitting any operation. */
export async function readDirectorySnapshot(
  db: SnapshotDB, rootId: string, path: readonly string[],
): Promise<{ listing: Extract<DirectoryListing, { status: 'complete' }>; identity: string | null } | null> {
  if (isReservedTrashPath(path) || path.some((part) => !part || part === '.' || part === '..' || /[\/\0]/.test(part))) return null;
  let result: { listing: Extract<DirectoryListing, { status: 'complete' }>; identity: string | null } | null = null;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const marker = await tx.getFirstAsync<Snapshot>(
      `SELECT s.parent_id, s.label, s.directory_label, p.provider_id AS identity
       FROM directory_snapshots s LEFT JOIN items p ON p.root_id = s.root_id AND p.id = s.parent_id AND p.state = 'active'
       WHERE s.root_id = ? AND s.path = ?;`,
      rootId, path.join('/'),
    );
    if (!marker) return;
    const entries = await tx.getAllAsync<ScannedEntry>(
      `SELECT name, display_name AS displayName, kind, provider_id AS stableIdentity,
              size_bytes AS sizeBytes, modified_at AS modifiedAt, added_at AS addedAt
       FROM items WHERE root_id = ? AND parent_id IS ? AND state = 'active';`,
      rootId, marker.parent_id,
    );
    if (path.length && !marker.identity) return;
    result = { identity: marker.identity, listing: { status: 'complete', rootId, label: marker.label,
      ...(marker.directory_label ? { directoryLabel: marker.directory_label } : {}), entries } };
  });
  return result;
}

/** Read a completed index without contacting the file provider. */
export async function readIndexedDirectory(db: SnapshotDB, rootId: string, path: readonly string[]): Promise<DirectoryListing> {
  return (await readDirectorySnapshot(db, rootId, path))?.listing ?? { status: 'incomplete' };
}

/** Give each folder in a listing the total size of the indexed files below it. */
export async function withFolderSizes<T extends Extract<DirectoryListing, { status: 'complete' }>>(
  db: Pick<SQLiteDatabase, 'getAllAsync'>, listing: T, path: readonly string[],
): Promise<T> {
  if (!listing.entries.some((entry) => entry.kind === 'folder')) return listing;
  const rows = await db.getAllAsync<{ name: string; size: number }>(
    `WITH RECURSIVE tree(name, id, size) AS (
       SELECT folder.name, folder.id, 0 FROM directory_snapshots AS snapshot
       CROSS JOIN items AS folder ON folder.root_id = snapshot.root_id AND folder.parent_id IS snapshot.parent_id
       WHERE snapshot.root_id = ? AND snapshot.path = ? AND folder.kind = 'folder' AND folder.state = 'active'
       UNION ALL
       SELECT tree.name, child.id, COALESCE(child.size_bytes, 0) FROM tree
       CROSS JOIN items AS child ON child.parent_id = tree.id
       WHERE child.root_id = ? AND child.state = 'active'
     )
     SELECT name, SUM(size) AS size FROM tree GROUP BY name;`,
    listing.rootId, path.join('/'), listing.rootId,
  );
  const sizes = new Map(rows.map((row) => [row.name, row.size]));
  return { ...listing, entries: listing.entries.map((entry) => entry.kind === 'folder' && sizes.has(entry.name)
    ? { ...entry, folderSizeBytes: sizes.get(entry.name) } : entry) };
}

/** All indexed active folders must have their own complete, matching marker. */
export async function hasCompleteDirectorySnapshots(db: Pick<SQLiteDatabase, 'getFirstAsync'>, rootId: string) {
  const result = await db.getFirstAsync<{ complete: number }>(
    `SELECT EXISTS(SELECT 1 FROM directory_snapshots WHERE root_id = ? AND path = '' AND parent_id IS NULL)
       AND NOT EXISTS(SELECT 1 FROM items AS item
         LEFT JOIN directory_snapshots AS snapshot ON snapshot.root_id = item.root_id
           AND snapshot.path = item.relative_path AND snapshot.parent_id = item.id
         WHERE item.root_id = ? AND item.kind = 'folder' AND item.state = 'active'
           AND (item.provider_id IS NULL OR snapshot.path IS NULL)) AS complete;`, rootId, rootId,
  );
  return result?.complete === 1;
}

export async function readDirectorySnapshotIdentity(
  db: Pick<SQLiteDatabase, 'getFirstAsync'>, rootId: string, path: readonly string[],
) {
  if (isReservedTrashPath(path) || path.some((part) => !part || part === '.' || part === '..' || /[\/\0]/.test(part))) return null;
  const snapshot = await db.getFirstAsync<{ identity: string | null }>(
    `SELECT parent.provider_id AS identity FROM directory_snapshots AS snapshot
     LEFT JOIN items AS parent ON parent.root_id = snapshot.root_id AND parent.id = snapshot.parent_id
       AND parent.state = 'active' AND parent.kind = 'folder'
     WHERE snapshot.root_id = ? AND snapshot.path = ?;`, rootId, path.join('/'),
  );
  return snapshot && (!path.length || snapshot.identity) ? snapshot : null;
}

/** Invalidate a changed directory without discarding unrelated subtrees. */
export async function invalidateDirectoryListing(db: Pick<SQLiteDatabase, 'runAsync'>, rootId: string, path: readonly string[]) {
  refreshPreviewCache();
  clearPartialDirectories(rootId);
  await db.runAsync('DELETE FROM directory_snapshots WHERE root_id = ? AND path = ?;', rootId, path.join('/'));
}

export async function invalidateDirectorySnapshots(
  db: Pick<SQLiteDatabase, 'runAsync'>, rootId: string, path?: readonly string[],
) {
  clearPartialDirectories(rootId);
  refreshPreviewCache();
  if (!path?.length) {
    await db.runAsync('DELETE FROM directory_snapshots WHERE root_id = ?;', rootId);
    return;
  }
  const directory = path.join('/');
  await db.runAsync(
    `DELETE FROM directory_snapshots WHERE root_id = ? AND
       (path = ? OR path = ? OR substr(path, 1, length(?) + 1) = ? || '/');`,
    rootId, directory, path.slice(0, -1).join('/'), directory, directory,
  );
}

/** A failed refresh must not leave a complete marker for the next visit.
 * Indexed items remain intact until a complete listing is obtained. */
export async function readFreshDirectory(
  db: Pick<SQLiteDatabase, 'runAsync'>, root: string | null, path: readonly string[],
  read: () => Promise<DirectoryListing>, signal?: AbortSignal, preserveSnapshotOnFailure = false,
): Promise<DirectoryListing> {
  const invalidate = async () => {
    if (preserveSnapshotOnFailure) return;
    // A failed child scan cannot invalidate unrelated visited directories or
    // their thumbnails. Only invalidate covers affected by this directory.
    if (root) invalidateDirectoryPreviews(root, path);
    if (root) await db.runAsync('DELETE FROM directory_snapshots WHERE root_id = ? AND path = ?;', root, path.join('/'));
  };
  let listing: DirectoryListing;
  try { listing = await read(); }
  catch (error) { if (!signal?.aborted) await invalidate(); throw error; }
  if (signal?.aborted) throw new Error('Directory refresh cancelled');
  if (listing.status !== 'complete' || listing.partial || (root && listing.rootId !== root)) await invalidate();
  if (listing.status === 'complete' && root && listing.rootId !== root) return { status: 'needs_access' };
  return listing;
}
