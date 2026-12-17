import type { SQLiteDatabase } from 'expo-sqlite';

type MediaDatabase = Pick<SQLiteDatabase, 'runAsync' | 'getAllAsync' | 'getFirstAsync'>;

export type MediaRow = {
  id: string;
  kind: 'folder' | 'photo' | 'video';
  name: string;
  relative_path: string;
  provider_id: string | null;
};

export async function setFavorite(
  db: MediaDatabase, rootId: string, itemId: string, favorite: boolean, now?: number,
): Promise<boolean> {
  if (!favorite) {
    const deleted = await db.runAsync(
      `DELETE FROM favorites WHERE item_id = ?
       AND EXISTS (SELECT 1 FROM items WHERE id = ? AND root_id = ?);`,
      itemId, itemId, rootId,
    );
    return deleted.changes === 1;
  }
  const inserted = await db.runAsync(
    `INSERT INTO favorites (item_id, created_at)
     SELECT id, ? FROM items WHERE id = ? AND root_id = ? AND state = 'active'
       AND kind IN ('folder', 'photo', 'video')
     ON CONFLICT(item_id) DO NOTHING;`,
    now ?? Date.now(), itemId, rootId,
  );
  return inserted.changes === 1;
}

export function getFavorites(db: MediaDatabase, rootId: string, limit: number, offset = 0): Promise<MediaRow[]> {
  return db.getAllAsync<MediaRow>(
    `SELECT item.id, item.kind, item.name, item.relative_path, item.provider_id FROM favorites AS favorite
     JOIN items AS item ON item.id = favorite.item_id
     WHERE item.root_id = ? AND item.state = 'active'
     ORDER BY favorite.created_at DESC, item.id LIMIT ? OFFSET ?;`,
    rootId, limit, offset,
  );
}

export async function favoriteIndexedEntry(
  db: MediaDatabase, rootId: string, path: string, providerId: string, now: number,
): Promise<boolean> {
  const indexed = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND provider_id = ?
       AND state = 'active' AND kind IN ('folder', 'photo', 'video');`,
    rootId, path, providerId,
  );
  if (!indexed) return false;
  await setFavorite(db, rootId, indexed.id, true, now);
  return true;
}

export type HistoryRow = MediaRow & {
  position_ms: number;
  duration_ms: number | null;
  last_played_at: number;
  completed: 0 | 1;
};

export async function savePlayback(
  db: MediaDatabase,
  change: {
    rootId: string; itemId: string; positionMs: number; durationMs: number | null;
    playedAt: number; completed: boolean; enabled: boolean;
  },
): Promise<boolean> {
  if (!change.enabled || !Number.isFinite(change.positionMs)) return false;
  const duration = change.durationMs !== null && Number.isFinite(change.durationMs)
    ? Math.max(0, Math.round(change.durationMs)) : null;
  const position = Math.min(Math.max(0, Math.round(change.positionMs)), duration ?? Number.MAX_SAFE_INTEGER);
  const saved = await db.runAsync(
    `INSERT INTO playback_histories (item_id, position_ms, duration_ms, last_played_at, completed)
     SELECT id, ?, ?, ?, ? FROM items WHERE id = ? AND root_id = ? AND state = 'active' AND kind = 'video'
     ON CONFLICT(item_id) DO UPDATE SET
       position_ms = excluded.position_ms, duration_ms = excluded.duration_ms,
       last_played_at = excluded.last_played_at, completed = excluded.completed
     WHERE excluded.last_played_at >= playback_histories.last_played_at;`,
    position, duration, change.playedAt, Number(change.completed), change.itemId, change.rootId,
  );
  return saved.changes === 1;
}

export function getPlaybackHistory(db: MediaDatabase, rootId: string, limit: number, offset = 0): Promise<HistoryRow[]> {
  return db.getAllAsync<HistoryRow>(
    `SELECT item.id, item.kind, item.name, item.relative_path, item.provider_id, history.position_ms, history.duration_ms,
            history.last_played_at, history.completed
     FROM playback_histories AS history JOIN items AS item ON item.id = history.item_id
     WHERE item.root_id = ? AND item.state = 'active'
     ORDER BY history.last_played_at DESC, item.id LIMIT ? OFFSET ?;`,
    rootId, limit, offset,
  );
}

export async function clearPlayback(db: MediaDatabase, rootId: string, itemId: string | null = null): Promise<void> {
  await db.runAsync(
    `DELETE FROM playback_histories
       WHERE item_id IN (SELECT id FROM items WHERE root_id = ? AND (? IS NULL OR id = ?));`,
    rootId, itemId, itemId,
  );
}
