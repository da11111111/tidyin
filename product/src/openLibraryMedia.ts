import type { SQLiteDatabase } from 'expo-sqlite';

import { favoriteIndexedEntry, saveAlbumCover, savePlayback } from './mediaIndex';
import { limitHistory, readPlaybackSettings } from './playbackSettings';
import { getCoverImage, openScopedMedia } from './rootFiles';

export type LibraryMedia = { path: string; identity: string | null; kind: 'photo' | 'video' };

export async function openLibraryMedia(
  db: SQLiteDatabase,
  source: LibraryMedia & { rootId: string; dismissTitle: string; speedTitle?: string; cancelTitle?: string;
    coverTitle?: string; favoriteTitle?: string; onCoverSaved?: () => void },
  entries: readonly LibraryMedia[] = [source],
): Promise<boolean> {
  const settings = await readPlaybackSettings(db);
  const playlist = entries.some((entry) => entry.path === source.path) ? entries : [source];
  let index = playlist.findIndex((entry) => entry.path === source.path);
  const videoOrder = playlist.flatMap(({ kind }, index) => kind === 'video' ? [index] : []);
  if (settings.shufflePlayback) {
    for (let index = videoOrder.length - 1; index > 0; index--) {
      const random = Math.floor(Math.random() * (index + 1));
      [videoOrder[index], videoOrder[random]] = [videoOrder[random], videoOrder[index]];
    }
  }
  const playedVideos = new Set<number>();
  let continuing = false;
  for (;;) {
    const current = playlist[index];
    if (current.kind === 'video') playedVideos.add(index);
    const advance = settings.continuousPlayback && current.kind === 'video' && !settings.loopPlayback
      ? (settings.shufflePlayback
        ? videoOrder.find((candidate) => !playedVideos.has(candidate))
        : videoOrder.find((candidate) => candidate > index))
      : undefined;
    const result = await openOne(db, source.rootId, current, settings, {
      dismissTitle: source.dismissTitle,
      speedTitle: source.speedTitle ?? '',
      cancelTitle: source.cancelTitle ?? source.dismissTitle,
      autoPlay: String(settings.autoPlay),
      loop: String(settings.loopPlayback),
      continuing: String(continuing),
      advance: String(advance !== undefined),
      previous: String(index > 0),
      next: String(index < playlist.length - 1),
      ...(source.coverTitle && current.identity && current.path.includes('/') ? { coverTitle: source.coverTitle } : {}),
      ...(source.favoriteTitle && current.identity ? { favoriteTitle: source.favoriteTitle } : {}),
    });
    if (result.status !== 'closed') return false;
    continuing = result.action === 'advance';
    if (result.action === 'advance' && advance !== undefined) index = advance;
    else if (result.action === 'previous' && index > 0) index--;
    else if (result.action === 'next' && index < playlist.length - 1) index++;
    else {
      if (result.action === 'cover') {
        if (!current.identity || (current.kind === 'video' && result.positionMs === undefined)) return false;
        const frame = current.kind === 'video'
          ? Math.round(Math.min(result.positionMs ?? 0, Math.max(0, (result.durationMs ?? Infinity) - 1))) : null;
        const jpeg = await getCoverImage(source.rootId, current.path, current.identity, current.kind === 'video', frame ?? 0);
        if (!jpeg || !await saveAlbumCover(db, source.rootId, current.path, current.identity, jpeg, frame)) return false;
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
  const result = await openScopedMedia(rootId, path, identity, video, resume, options);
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
