import type { SQLiteDatabase } from 'expo-sqlite';

import { selectionPath } from './moveSelection';
import { isSharedRoot, keepsNoTrash, retireShareSources } from './rootFiles';
import { purgeTrashEntry, trashSelected } from './trash';
import type { ZipSelection } from './zipSelection';

// Over the network, or on another drive, nothing is kept: move into the app's folder, then remove for good.
export async function retireSources(db: SQLiteDatabase, sources: readonly ZipSelection[]) {
  const rootId = sources[0]?.rootId;
  // On a share the app is connected to, the archive operation itself knows what it read.
  if (rootId && isSharedRoot(rootId)) return retireShareSources(rootId);
  if (!rootId || !await keepsNoTrash(rootId)) return trashSelected(db, sources);
  const itemIDs: string[] = [];
  for (const source of sources) {
    const row = await db.getFirstAsync<{ id: string }>(
      "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND state = 'active';",
      rootId, selectionPath(source),
    );
    if (row) itemIDs.push(row.id);
  }
  const moved = await trashSelected(db, sources);
  if (moved !== 'committed') return moved;
  return await purgeItems(db, rootId, itemIDs) ? moved : 'partial';
}

export async function purgeItems(db: SQLiteDatabase, rootId: string, itemIDs: readonly string[]) {
  let complete = true;
  for (const itemID of itemIDs) {
    const row = await db.getFirstAsync<{ id: string }>(
      'SELECT id FROM trash WHERE root_id = ? AND item_id = ? AND state IN (\'held\', \'purge_pending\');',
      rootId, itemID,
    );
    if (!row || !await purgeTrashEntry(db, rootId, row.id, true)) complete = false;
  }
  return complete;
}
