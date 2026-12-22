import type { SQLiteDatabase } from 'expo-sqlite';
import type { FileObservation } from './moveRecovery.ts';
import { sameEntryIdentity } from './fileIdentity.ts';

type CoverOwnerDatabase = Pick<SQLiteDatabase, 'getFirstAsync' | 'runAsync'>;
export type VerifiedCoverFolder = { name: string; path: string; identity: string };
type Folder = VerifiedCoverFolder;

export async function observeCoverFolders(
  rootId: string, parts: readonly string[], observe: (rootId: string, path: string) => Promise<FileObservation>,
): Promise<Folder[] | null> {
  const folders: Folder[] = [];
  for (const name of parts) {
    const path = folders.length ? `${folders[folders.length - 1].path}/${name}` : name;
    const folder = await observe(rootId, path);
    if (folder.state !== 'present' || !folder.fingerprint?.startsWith('folder:')) return null;
    folders.push({ name, path, identity: folder.fingerprint });
  }
  return folders;
}

/** Register only the verified path, without certifying a full directory listing. */
export async function registerCoverOwner(tx: CoverOwnerDatabase, rootId: string, folders: readonly Folder[], rootLabel?: string) {
  if (rootLabel) {
    await tx.runAsync(`INSERT INTO roots (id, locator, provider, label, access_state, created_at)
      VALUES (?, ?, 'ios-files', ?, 'accessible', ?) ON CONFLICT(id) DO NOTHING;`, rootId, rootId, rootLabel, Date.now());
  }
  if (!await tx.getFirstAsync("SELECT id FROM roots WHERE id = ? AND access_state = 'accessible';", rootId)) {
    throw new Error('Cover root is unavailable');
  }
  let parentId: string | null = null;
  const replaced: Folder[] = [];
  for (const { name, path, identity } of folders) {
    const current: { id: string; parent_id: string | null; provider_id: string | null; kind: string } | null = await tx.getFirstAsync(
      "SELECT id, parent_id, provider_id, kind FROM items WHERE root_id = ? AND relative_path = ? AND state = 'active';", rootId, path,
    );
    if (current?.kind === 'folder' && sameEntryIdentity(current.provider_id, identity) && current.parent_id === parentId) {
      parentId = current.id;
      continue;
    }
    const known: { id: string; parent_id: string | null; relative_path: string; state: string; kind: string } | null = await tx.getFirstAsync(
      `SELECT id, parent_id, relative_path, state, kind FROM items WHERE root_id = ? AND provider_id = ?
       ORDER BY CASE state WHEN 'active' THEN 0 WHEN 'trashed' THEN 1 ELSE 2 END LIMIT 1;`, rootId, identity,
    );
    if (known && (known.state === 'trashed' || known.relative_path !== path || known.kind !== 'folder'
        || known.parent_id !== parentId || known.state === 'active')) throw new Error('Cover folder identity conflicts with its index');
    if (current) {
      replaced.push({name, path, identity});
      // Keep previous records and covers attached to their original identities.
      await tx.runAsync(`WITH RECURSIVE subtree(id) AS (
         SELECT ? UNION SELECT child.id FROM subtree CROSS JOIN items AS child ON child.parent_id = subtree.id
         WHERE child.root_id = ? AND child.state = 'active'
       ) UPDATE items SET state = 'inaccessible' WHERE root_id = ? AND id IN (SELECT id FROM subtree);`, current.id, rootId, rootId);
    }
    if (known) {
      await tx.runAsync("UPDATE items SET state = 'active' WHERE id = ?;", known.id);
      parentId = known.id;
      continue;
    }
    const inserted: { id: string } | null = await tx.getFirstAsync(
      `INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
       VALUES (lower(hex(randomblob(16))), ?, ?, 'folder', ?, ?, ?, ?, 'active', 0) RETURNING id;`,
      rootId, parentId, name, path, identity, Date.now(),
    );
    if (!inserted) throw new Error('Could not index cover folder');
    parentId = inserted.id;
  }
  if (!parentId) throw new Error('Cover folder is unavailable');
  return { id: parentId, replaced };
}
