import type { SQLiteDatabase } from 'expo-sqlite';
import { reportDiagnostic } from './diagnostics.ts';
import type { FileObservation } from './moveRecovery.ts';
import { observeCoverFolders, registerCoverOwner, type VerifiedCoverFolder } from './coverOwnerIndex.ts';
import { publishCoverReplacements } from './coverNavigation.ts';
import { invalidateDirectoryPreviews } from './previewCache.ts';
import { isReservedTrashPath } from './trashPaths.ts';
import { sameEntryIdentity } from './fileIdentity.ts';

type MediaDatabase = Pick<SQLiteDatabase, 'runAsync' | 'getAllAsync' | 'getFirstAsync'>;

export type MediaRow = {
  id: string;
  kind: 'folder' | 'photo' | 'video';
  name: string;
  display_name: string | null;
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
    `SELECT item.id, item.kind, item.name, item.display_name, item.relative_path, item.provider_id FROM favorites AS favorite
     JOIN items AS item ON item.id = favorite.item_id
     WHERE item.root_id = ? AND item.state = 'active'
     ORDER BY favorite.created_at DESC, item.id LIMIT ? OFFSET ?;`,
    rootId, limit, offset,
  );
}

export async function favoriteIndexedEntry(
  db: MediaDatabase, rootId: string, path: string, providerId: string, now: number,
): Promise<boolean> {
  const candidates = await db.getAllAsync<{ id: string; provider_id: string | null }>(
    `SELECT id, provider_id FROM items WHERE root_id = ? AND relative_path = ?
       AND state = 'active' AND kind IN ('folder', 'photo', 'video');`,
    rootId, path,
  );
  // SMB may report other device and file numbers than the ones saved.
  const indexed = candidates.find((row) => sameEntryIdentity(row.provider_id, providerId));
  if (!indexed) return false;
  await setFavorite(db, rootId, indexed.id, true, now);
  return true;
}

export async function saveAlbumCover(
  db: MediaDatabase, rootId: string, sourcePath: string, identity: string, jpeg: string, frameMs: number | null,
  ownerIdentity: string | null = null,
) {
  const result = await db.runAsync(
    `INSERT INTO covers (owner_id, source_id, mode, frame_ms, jpeg_base64)
     SELECT owner.id, source.id, 'manual', ?, ?
     FROM items AS source JOIN items AS owner ON owner.id = source.parent_id
     WHERE source.root_id = ? AND source.relative_path = ? AND source.provider_id = ?
       AND source.state = 'active' AND source.kind IN ('photo', 'video')
       AND owner.root_id = source.root_id AND owner.kind = 'folder' AND owner.state = 'active'
       AND (? IS NULL OR owner.provider_id = ?)
     ON CONFLICT(owner_id) DO UPDATE SET source_id = excluded.source_id, mode = 'manual',
       frame_ms = excluded.frame_ms, jpeg_base64 = excluded.jpeg_base64, asset_key = NULL;`,
    frameMs, jpeg, rootId, sourcePath, identity, ownerIdentity, ownerIdentity,
  );
  return result.changes === 1;
}

/** Save a cover after the native image reader has verified the source identity.
 * A partial listing may not have indexed this item yet. Add only that verified
 * item under an existing active parent; never mark the directory complete. */
export async function saveVerifiedAlbumCover(
  db: MediaDatabase & Pick<SQLiteDatabase, 'withExclusiveTransactionAsync'>,
  rootId: string, sourcePath: string, identity: string, kind: 'photo' | 'video', jpeg: string, frameMs: number | null,
  observeOwner?: (rootId: string, path: string) => Promise<FileObservation>,
  rootLabel?: string,
) {
  const parts = sourcePath.split('/');
  if (!identity || parts.length < 2 || parts.some((part) => !part || part === '.' || part === '..' || part.includes('\0'))
      || isReservedTrashPath(parts) || !jpeg) return false;
  const name = parts[parts.length - 1];
  const parent = parts.slice(0, -1).join('/');
  const observed = await observeOwner?.(rootId, parent);
  const ownerIdentity = observed?.state === 'present' ? observed.fingerprint : null;
  if (observeOwner && !ownerIdentity?.startsWith('folder:')) {
    reportDiagnostic('albumCover', 'ownerUnavailable');
    return false;
  }
  let saved = false;
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync(
      `INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
       SELECT lower(hex(randomblob(16))), root_id, id, ?, ?, ?, ?, ?, 'active', 0 FROM items
       WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active'
       AND (? IS NULL OR provider_id = ?)
       AND NOT EXISTS (SELECT 1 FROM items AS existing WHERE existing.root_id = ? AND existing.state <> 'trashed'
         AND (existing.relative_path = ? OR existing.provider_id = ?));`,
      kind, name, sourcePath, identity, Date.now(), rootId, parent, ownerIdentity, ownerIdentity, rootId, sourcePath, identity,
    );
    saved = await saveAlbumCover(tx, rootId, sourcePath, identity, jpeg, frameMs, ownerIdentity);
  });
  if (saved) {
    invalidateDirectoryPreviews(rootId, parts.slice(0, -1));
    return true;
  }
  if (!observeOwner) return false;

  // The image was generated from the verified source. When that source cannot
  // be linked to the index, the JPEG can still belong to the verified album.
  const folders = await observeCoverFolders(rootId, parts.slice(0, -1), observeOwner);
  if (!folders || !sameEntryIdentity(folders.at(-1)?.identity ?? null, ownerIdentity)) {
    reportDiagnostic('albumCover', 'ownerUnavailable');
    return false;
  }
  let ownerReplaced: VerifiedCoverFolder[] = [];
  await db.withExclusiveTransactionAsync(async (tx) => {
    const owner = await registerCoverOwner(tx, rootId, folders, rootLabel);
    await tx.runAsync(
      `INSERT INTO covers (owner_id, source_id, mode, frame_ms, jpeg_base64) VALUES (?, NULL, 'manual', ?, ?)
       ON CONFLICT(owner_id) DO UPDATE SET source_id = NULL, mode = 'manual',
         frame_ms = excluded.frame_ms, jpeg_base64 = excluded.jpeg_base64, asset_key = NULL;`, owner.id, frameMs, jpeg,
    );
    ownerReplaced = owner.replaced;
  });
  publishCoverReplacements(rootId, ownerReplaced);
  invalidateDirectoryPreviews(rootId, parts.slice(0, -1));
  return true;
}

export async function readAlbumCover(db: MediaDatabase, rootId: string, path: string, identity: string) {
  const row = await db.getFirstAsync<{ jpeg_base64: string | null }>(
    `SELECT cover.jpeg_base64 FROM covers AS cover JOIN items AS owner ON owner.id = cover.owner_id
     WHERE owner.root_id = ? AND owner.relative_path = ? AND owner.provider_id = ?
       AND owner.state = 'active' AND cover.mode = 'manual';`,
    rootId, path, identity,
  );
  return row?.jpeg_base64 ?? null;
}

export async function resetAlbumCover(db: MediaDatabase, rootId: string, path: string, identity: string) {
  await db.runAsync(
    `DELETE FROM covers WHERE owner_id IN (
       SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND provider_id = ? AND state = 'active'
     );`,
    rootId, path, identity,
  );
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
    `SELECT item.id, item.kind, item.name, item.display_name, item.relative_path, item.provider_id, history.position_ms, history.duration_ms,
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
