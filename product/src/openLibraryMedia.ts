import type { SQLiteDatabase } from 'expo-sqlite';

import { savePlayback } from './mediaIndex';
import { openScopedMedia } from './rootFiles';

export async function openLibraryMedia(
  db: SQLiteDatabase,
  source: { rootId: string; path: string; identity: string | null; kind: 'photo' | 'video'; dismissTitle: string },
): Promise<boolean> {
  const { rootId, path, identity, kind, dismissTitle } = source;
  const video = kind === 'video';
  const item = video && identity ? await db.getFirstAsync<{
    id: string; position_ms: number | null; completed: number | null;
  }>(
    `SELECT item.id, history.position_ms, history.completed FROM items AS item
     LEFT JOIN playback_histories AS history ON history.item_id = item.id
     WHERE item.root_id = ? AND item.relative_path = ? AND item.provider_id = ?
           AND item.kind = 'video' AND item.state = 'active';`,
    rootId, path, identity,
  ) : null;
  const resume = item && !item.completed ? item.position_ms ?? 0 : 0;
  const result = await openScopedMedia(rootId, path, identity, video, resume, dismissTitle);
  if (result.status !== 'closed') return false;
  if (item && typeof result.positionMs === 'number') {
    await savePlayback(db, {
      rootId, itemId: item.id, positionMs: result.positionMs, durationMs: result.durationMs ?? null,
      playedAt: Date.now(), completed: result.completed ?? false, enabled: true,
    });
  }
  return true;
}
