import type { SQLiteDatabase } from 'expo-sqlite';

import { persistAlbumCover } from './albumCoverSave';
import { currentIdentity } from './fileIdentity.ts';
import { reportDiagnostic } from './diagnostics';
import { favoriteIndexedEntry, saveVerifiedAlbumCover, savePlayback } from './mediaIndex';
import { limitHistory, readPlaybackSettings } from './playbackSettings';
import { getCoverImage, observeFile, openScopedMedia } from './rootFiles';

export type LibraryMedia = { path: string; identity: string | null; kind: 'photo' | 'video' };
export type LibraryMediaSource = LibraryMedia & {
  rootId: string; rootLabel?: string; dismissTitle: string; speedTitle?: string; cancelTitle?: string;
  coverTitle?: string; favoriteTitle?: string; autoPlay?: boolean; onCoverSaved?: () => void;
  onViewed?: (media: LibraryMedia) => void;
};
export type LibraryMediaSession = { source: LibraryMediaSource; entries: readonly LibraryMedia[] };

export async function openLibraryMedia(
  db: SQLiteDatabase,
  source: LibraryMediaSource,
  entries: readonly LibraryMedia[] = [source],
): Promise<boolean> {
  const settings = await readPlaybackSettings(db);
  const playlist = entries.some((entry) => entry.path === source.path) ? entries : [source];
  let index = playlist.findIndex((entry) => entry.path === source.path);
  const videoOrder = playlist.flatMap(({ kind }, index) => kind === 'video' ? [index] : []);
  let continuing = false;
  let fullscreen = false;
  for (;;) {
    const current = playlist[index];
    const photoPlaylistIndices = playlist.flatMap((entry, candidate) => entry.kind === 'photo' ? [candidate] : []);
    const advance = settings.continuousPlayback && current.kind === 'video'
      ? videoOrder.find((candidate) => candidate > index)
      : undefined;
    const result = await openOne(db, source.rootId, current, settings, {
      dismissTitle: source.dismissTitle,
      speedTitle: source.speedTitle ?? '',
      cancelTitle: source.cancelTitle ?? source.dismissTitle,
      autoPlay: String(source.autoPlay ?? settings.autoPlay),
      loop: 'false',
      continuing: String(continuing),
      fullscreen: String(fullscreen),
      advance: String(advance !== undefined),
      previous: String(index > 0),
      next: String(index < playlist.length - 1),
      ...(current.kind === 'photo' ? {
        // Saved numbers of the neighbours may be stale on SMB, and checking each
        // one would delay opening. Swiping only reads, inside the managed root.
        photoItems: JSON.stringify(photoPlaylistIndices.map((candidate) => ({
          path: playlist[candidate].path, identity: null,
        }))),
        photoIndex: String(photoPlaylistIndices.indexOf(index)),
      } : {}),
      ...(source.coverTitle && current.identity && current.path.includes('/') ? { coverTitle: source.coverTitle } : {}),
      ...(source.favoriteTitle && current.identity ? { favoriteTitle: source.favoriteTitle } : {}),
    });
    if (result.status !== 'closed') return false;
    if (current.kind === 'photo' && Number.isInteger(result.photoIndex)) {
      const viewedIndex = photoPlaylistIndices[result.photoIndex!];
      if (viewedIndex !== undefined) index = viewedIndex;
    }
    source.onViewed?.(playlist[index]);
    fullscreen = result.fullscreen ?? false;
    continuing = result.action === 'advance';
    if (result.action === 'advance' && advance !== undefined) index = advance;
    else if (result.action === 'previous' && index > 0) index--;
    else if (result.action === 'next' && index < playlist.length - 1) index++;
    else {
      if (result.action === 'cover') {
        const { path, identity, kind } = playlist[index];
        if (!identity || (kind === 'video' && result.positionMs === undefined)) {
          reportDiagnostic('albumCover', !identity ? 'sourceUnavailable' : 'positionUnavailable');
          return false;
        }
        const frame = kind === 'video'
          ? Math.round(Math.min(result.positionMs ?? 0, Math.max(0, (result.durationMs ?? Infinity) - 1))) : null;
        const readable = await currentIdentity(identity, () => observeFile(source.rootId, path));
        const saved = await persistAlbumCover(
          () => getCoverImage(source.rootId, path, readable, kind === 'video', frame ?? 0),
          (jpeg) => saveVerifiedAlbumCover(db, source.rootId, path, identity, kind, jpeg, frame, observeFile, source.rootLabel),
        );
        if (saved !== 'saved') return false;
        source.onCoverSaved?.();
      }
      if (result.action === 'favorite' && current.identity) {
        return favoriteIndexedEntry(db, source.rootId, current.path, current.identity, Date.now());
      }
      return true;
    }
  }
}

async function openOne(
  db: SQLiteDatabase, rootId: string, { path, identity, kind }: LibraryMedia,
  settings: Awaited<ReturnType<typeof readPlaybackSettings>>, options: Record<string, string>,
) {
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
  const resume = settings.resumePlayback && item && !item.completed ? item.position_ms ?? 0 : 0;
  const readable = identity ? await currentIdentity(identity, () => observeFile(rootId, path)) : identity;
  const result = await openScopedMedia(rootId, path, readable, video, resume, options);
  const position = result.status === 'closed' ? result.positionMs : undefined;
  if (result.status === 'closed' && item && typeof position === 'number') {
    await db.withExclusiveTransactionAsync(async (tx) => {
      const settings = await readPlaybackSettings(tx);
      if (await savePlayback(tx, {
        rootId, itemId: item.id, positionMs: position, durationMs: result.durationMs ?? null,
        playedAt: Date.now(), completed: result.completed ?? false, enabled: settings.recordHistory,
      })) await limitHistory(tx, settings.historyLimit);
    });
  }
  return result;
}
