import type { SQLiteDatabase } from 'expo-sqlite';

import { invalidateDirectoryVisits } from './directoryVisitEpoch.ts';
import { invalidateDirectoryPreviews } from './previewCache.ts';

type Marker = { path: string; parent_id: string | null; label: string; directory_label: string | null; scanned_at: number };

/** The saved lists a change made by the app touches, taken before its rows are changed. The rows are the
 * list, so once they follow the files it is right again; the triggers would drop it, and the whole folder
 * would be read again. `inside` names the folders by item id (null is the top). `moved` also carries the
 * lists below a folder over to its new place. Both calls belong in the transaction that changes the rows. */
export async function takeSnapshots(
  tx: Pick<SQLiteDatabase, 'getAllAsync'>, rootId: string, inside: readonly (string | null)[],
  moved?: { from: string; to: string },
) {
  const kept: Marker[] = [];
  const columns = 'path, parent_id, label, directory_label, scanned_at';
  for (const parent of new Set(inside)) {
    kept.push(...await tx.getAllAsync<Marker>(
      `SELECT ${columns} FROM directory_snapshots WHERE root_id = ? AND parent_id IS ?;`, rootId, parent));
  }
  if (moved) {
    const below = await tx.getAllAsync<Marker>(
      `SELECT ${columns} FROM directory_snapshots WHERE root_id = ?
         AND (path = ? OR substr(path, 1, length(?) + 1) = ? || '/');`, rootId, moved.from, moved.from, moved.from);
    // The name shown for the folder itself was that of its old place.
    kept.push(...below.map((marker) => ({ ...marker, path: moved.to + marker.path.slice(moved.from.length),
      directory_label: marker.path === moved.from ? null : marker.directory_label })));
  }
  return kept;
}

export async function putSnapshotsBack(tx: Pick<SQLiteDatabase, 'runAsync'>, rootId: string, kept: readonly Marker[]) {
  for (const { path, parent_id, label, directory_label, scanned_at } of kept) {
    await tx.runAsync(
      `INSERT INTO directory_snapshots (root_id, path, parent_id, label, directory_label, scanned_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(root_id, path) DO NOTHING;`,
      rootId, path, parent_id, label, directory_label, scanned_at);
  }
}

/** Once the change is written: what the app remembers of these folders is from before it. */
export function savedListsChanged(rootId: string, folders: readonly (readonly string[])[]) {
  invalidateDirectoryVisits();
  for (const folder of folders) invalidateDirectoryPreviews(rootId, folder);
}
