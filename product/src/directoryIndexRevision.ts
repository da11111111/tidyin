import type { SQLiteDatabase } from 'expo-sqlite';

import { sameEntryIdentity } from './fileIdentity.ts';

type RevisionReader = Pick<SQLiteDatabase, 'getFirstAsync' | 'getAllAsync'>;
type RevisionRow = {
  id: string; name: string; kind: string; state: string; provider_id: string | null;
  parent_id: string | null; relative_path: string; size_bytes: number | null; modified_at: number | null;
  display_name: string | null; scan_generation: number;
};

/** A missing folder can mark its entire subtree missing. Capture descendants
 * as well as direct children so a concurrent insertion cannot be swept away. */
export async function readDirectoryIndexRevision(
  tx: RevisionReader, root: string, path: readonly string[], identity: string | null,
) {
  let parent: string | null = null;
  let rootAccess: string | null = null;
  if (path.length) {
    if (!identity) throw new Error('Folder identity is required');
    const row = await tx.getFirstAsync<{ id: string; provider_id: string | null }>(
      "SELECT id, provider_id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active';",
      root, path.join('/'),
    );
    // Children of an older folder at the same path do not belong to this identity.
    if (!row || !sameEntryIdentity(row.provider_id, identity)) return JSON.stringify([null, []]);
    parent = row.id;
  } else {
    rootAccess = (await tx.getFirstAsync<{ access_state: string }>(
      'SELECT access_state FROM roots WHERE id = ?;', root,
    ))?.access_state ?? null;
  }
  const rows = await tx.getAllAsync<RevisionRow>(
    `WITH RECURSIVE scope(id) AS (
       SELECT id FROM items WHERE root_id = ? AND parent_id IS ? AND state <> 'trashed'
       UNION
       SELECT child.id FROM scope CROSS JOIN items AS child ON child.parent_id = scope.id
       WHERE child.root_id = ? AND child.state <> 'trashed'
     )
     SELECT id, parent_id, name, kind, state, provider_id, relative_path, size_bytes, modified_at, display_name, scan_generation
     FROM items WHERE root_id = ? AND id IN (SELECT id FROM scope) ORDER BY id;`, root, parent, root, root,
  );
  return JSON.stringify([rootAccess, rows.map((row) => [
    row.id, row.parent_id, row.name, row.kind, row.state, row.provider_id, row.relative_path, row.size_bytes,
    row.modified_at, row.display_name, row.scan_generation,
  ])]);
}

export async function captureDirectoryIndexRevision(
  db: Pick<SQLiteDatabase, 'withExclusiveTransactionAsync'>, root: string, path: readonly string[], identity: string | null,
) {
  let revision = '';
  await db.withExclusiveTransactionAsync(async (tx) => {
    revision = await readDirectoryIndexRevision(tx, root, path, identity);
  });
  return revision;
}
