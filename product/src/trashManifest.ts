import type { SQLiteDatabase } from 'expo-sqlite';
import type { TrashRow } from './trashTypes';

export async function readTrashManifest(
  db: SQLiteDatabase, rootId: string, id: string,
  entry: Pick<TrashRow, 'trash_locator' | 'original_locator' | 'fingerprint'>,
) {
  const leaf = entry.trash_locator.split('/').at(-1);
  if (!leaf) return null;
  const members = await db.getAllAsync<{ relative_path: string; provider_id: string | null }>(
    `SELECT item.relative_path, item.provider_id FROM trash_members AS membership
     JOIN items AS item ON item.id = membership.item_id
     WHERE membership.trash_id = ? AND item.root_id = ? AND item.state = 'trashed'
       AND membership.previous_state = 'active';`, id, rootId,
  );
  const manifest: Record<string, string> = {};
  for (const member of members) {
    if (!member.provider_id) return null;
    if (member.relative_path === entry.original_locator) manifest[leaf] = member.provider_id;
    else if (member.relative_path.startsWith(entry.original_locator + '/')) {
      manifest[leaf + member.relative_path.slice(entry.original_locator.length)] = member.provider_id;
    } else return null;
  }
  return manifest[leaf] === entry.fingerprint ? manifest : null;
}
