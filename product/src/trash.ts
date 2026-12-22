import type { SQLiteDatabase } from 'expo-sqlite';
import { moveToOwnedTrash, readPublicDirectory } from './archiveDisposal';
import { reportDiagnostic } from './diagnostics.ts';
import { indexListing } from './libraryIndex';
import { planTrashSelection } from './trashPlan';
import type { TrashRow } from './trashTypes';
import { isReservedTrashPath } from './trashPaths';
export type { TrashRow } from './trashTypes';
export { refreshRetentionClock } from './trashRetention';
export { restoreTrash, reconcileTrashRestores } from './trashRestore';
export { purgeTrashEntry, purgeExpiredTrash } from './trashPurge';

export async function trashSelected(db: SQLiteDatabase, selection: Parameters<typeof planTrashSelection>[0]) {
  const plan = planTrashSelection(selection);
  if (!plan) { reportDiagnostic('trash', 'planRejected'); return 'blocked'; }
  if (plan.items.some((item) => isReservedTrashPath([...item.path, item.name]))) { reportDiagnostic('trash', 'reservedPath'); return 'blocked'; }
  const candidates = [];
  for (const selected of plan.items) {
    const row = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM items WHERE root_id = ? AND relative_path = ?
       AND provider_id = ? AND kind = ? AND state = 'active';`,
      plan.rootId, selected.originalPath, selected.expectedIdentity, selected.kind,
    );
    if (!row) { reportDiagnostic('trash', 'indexRowMissing'); return 'blocked'; }
    if (selected.kind === 'folder' && !await indexTrashFolder(db, plan.rootId, [...selected.path, selected.name])) { reportDiagnostic('trash', 'folderNotIndexed'); return 'blocked'; }
    candidates.push({
      id: row.id, selection: selected,
      source: { path: selected.originalPath, fingerprint: selected.expectedIdentity },
    });
  }
  return moveToOwnedTrash(db, plan.rootId, candidates, 'trash');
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
