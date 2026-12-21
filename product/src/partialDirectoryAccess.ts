import type { SQLiteDatabase } from 'expo-sqlite';
import type { ScannedEntry } from './scanPlan.ts';
import { isReservedTrashPath } from './trashPaths.ts';

export function partialEntryKey(entry: Pick<ScannedEntry, 'name' | 'kind' | 'stableIdentity'>) {
  return JSON.stringify([entry.name, entry.kind, entry.stableIdentity]);
}

// A partial listing cannot update the index. Only match existing, unambiguous
// active rows; file operations still verify the original immediately before use.
export async function readPartialDirectoryAccess(
  db: Pick<SQLiteDatabase, 'getFirstAsync' | 'getAllAsync'>,
  rootId: string, path: readonly string[], entries: readonly ScannedEntry[],
  observeParent: (rootId: string, path: string) => Promise<string | null>,
): Promise<ReadonlySet<string>> {
  const result = new Set<string>();
  if (isReservedTrashPath(path) || path.some((part) => !part || part === '.' || part === '..' || /[\/\0]/.test(part))) return result;
  const root = await db.getFirstAsync("SELECT id FROM roots WHERE id = ? AND access_state = 'accessible';", rootId);
  if (!root) return result;
  const parentPath = path.join('/');
  const parentIdentity = path.length ? await observeParent(rootId, parentPath) : null;
  const parent = path.length && parentIdentity ? await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active' AND provider_id = ?;",
    rootId, parentPath, parentIdentity,
  ) : null;
  if (path.length && !parent) return result;
  const prefix = path.length ? parentPath + '/' : '';
  const rows = await db.getAllAsync<{ name: string; kind: ScannedEntry['kind']; stableIdentity: string }>(
    `SELECT child.name, child.kind, child.provider_id AS stableIdentity FROM items AS child
     WHERE child.root_id = ? AND child.parent_id IS ? AND child.state = 'active'
       AND child.provider_id IS NOT NULL AND child.relative_path = ? || child.name
       AND (SELECT COUNT(*) FROM items AS other WHERE other.root_id = child.root_id
         AND other.provider_id = child.provider_id) = 1;`,
    rootId, parent?.id ?? null, prefix,
  );
  const names = new Map<string, number>();
  const identities = new Map<string, number>();
  for (const entry of entries) {
    names.set(entry.name, (names.get(entry.name) ?? 0) + 1);
    if (entry.stableIdentity) identities.set(entry.stableIdentity, (identities.get(entry.stableIdentity) ?? 0) + 1);
  }
  const existing = new Set(rows.map(partialEntryKey));
  for (const entry of entries) {
    if (entry.stableIdentity && names.get(entry.name) === 1 && identities.get(entry.stableIdentity) === 1
        && entry.name && entry.name !== '.' && entry.name !== '..' && !/[\/\0]/.test(entry.name)
        && !isReservedTrashPath([...path, entry.name]) && existing.has(partialEntryKey(entry))) {
      result.add(partialEntryKey(entry));
    }
  }
  return result;
}
