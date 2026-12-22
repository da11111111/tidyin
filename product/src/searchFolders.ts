import type { SQLiteDatabase } from 'expo-sqlite';

import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import { isReservedTrashPath } from './trashPaths.ts';

export type FolderMatch = { path: readonly string[]; label: string; location: string };

const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase();

/** Folders below a place whose name matches. It reads the index itself: the saved lists are
 * dropped whenever something in a folder changes, so walking them can miss everything. */
export async function searchIndexedFolders(
  db: Pick<SQLiteDatabase, 'getAllAsync'>, rootId: string, under: readonly string[], name: string,
): Promise<FolderMatch[]> {
  const term = normalize(name.trim());
  if (!term) return [];
  const rows = await db.getAllAsync<{ name: string; shown: string | null; relative: string }>(
    `SELECT name, display_name AS shown, relative_path AS relative FROM items
     WHERE root_id = ? AND kind = 'folder' AND state = 'active' ORDER BY relative_path;`, rootId,
  );
  const labels = new Map(rows.map((row) => [row.relative, row.shown || row.name]));
  const prefix = under.map((part) => part + '/').join('');
  return rows.flatMap((row) => {
    const path = row.relative.split('/');
    const label = row.shown || row.name;
    if (!row.relative.startsWith(prefix) || isReservedTrashPath(path)
      || !(normalize(row.name).includes(term) || normalize(label).includes(term))) return [];
    const location = path.slice(under.length, -1)
      .map((part, index) => labels.get(path.slice(0, under.length + index + 1).join('/')) ?? part).join(' / ');
    return [{ path, label, location }];
  });
}

/** Every indexed entry below a folder, for the search on the main screen. */
export async function searchIndexedBelow(
  db: Pick<SQLiteDatabase, 'getAllAsync'>, rootId: string, under: readonly string[],
): Promise<LibraryMatch[]> {
  const rows = await db.getAllAsync<ScannedEntry & { relative: string }>(
    `SELECT name, display_name AS displayName, kind, provider_id AS stableIdentity, size_bytes AS sizeBytes,
            modified_at AS modifiedAt, added_at AS addedAt, relative_path AS relative
     FROM items WHERE root_id = ? AND state = 'active' ORDER BY relative_path;`, rootId,
  );
  const labels = new Map(rows.map((row) => [row.relative, row.displayName || row.name]));
  const prefix = under.map((part) => part + '/').join('');
  return rows.flatMap(({ relative, ...entry }) => {
    const parentPath = relative.split('/').slice(0, -1);
    if (!relative.startsWith(prefix) || isReservedTrashPath(relative.split('/'))) return [];
    const shown = parentPath.map((part, index) => index < under.length ? part
      : labels.get(parentPath.slice(0, index + 1).join('/')) ?? part);
    return [{ ...entry, parentPath, ...(shown.some((part, index) => part !== parentPath[index]) ? { parentDisplayPath: shown } : {}) }];
  });
}
