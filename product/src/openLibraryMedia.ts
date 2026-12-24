import type { SQLiteDatabase } from 'expo-sqlite';

import { persistAlbumCover } from './albumCoverSave';
import { currentIdentity, identityDifference, sameEntryIdentity } from './fileIdentity.ts';
import { reportDiagnostic } from './diagnostics';
import { describeOpenFailure, type OpenFailure } from './openFailure.ts';
import { favoriteIndexedEntry, saveVerifiedAlbumCover, savePlayback } from './mediaIndex';
import { limitHistory, readPlaybackSettings } from './playbackSettings';
import { getCoverImage, observeFile, openScopedMedia } from './rootFiles';

export type LibraryMedia = { path: string; identity: string | null; kind: 'photo' | 'video' };
export type LibraryMediaSource = LibraryMedia & {
  rootId: string; rootLabel?: string; dismissTitle: string; speedTitle?: string; cancelTitle?: string;
  coverTitle?: string; favoriteTitle?: string; autoPlay?: boolean; onCoverSaved?: () => void;
  onViewed?: (media: LibraryMedia) => void;
  /** Words for saving to Photos; without them the viewer offers no such command. */
  saveOptions?: Record<string, string>;
  /** Told why just before the opening answers false. */
  onFailure?: (failure: OpenFailure) => void;
  /** What the viewer writes over a page it cannot show. */
  unsupportedMessage?: string; unreadableMessage?: string;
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
  const videos = await readVideoItems(db, source.rootId, videoOrder.map((candidate) => playlist[candidate]));
  for (;;) {
    const current = playlist[index];
    const photoPlaylistIndices = playlist.flatMap((entry, candidate) => entry.kind === 'photo' ? [candidate] : []);
    const advance = settings.continuousPlayback && current.kind === 'video'
      ? videoOrder.find((candidate) => candidate > index)
      : undefined;
    const result = await openOne(source.rootId, current, resumeFor(videos, current, settings.resumePlayback), {
      dismissTitle: source.dismissTitle,
      unsupportedMessage: source.unsupportedMessage ?? '',
      unreadableMessage: source.unreadableMessage ?? '',
      speedTitle: source.speedTitle ?? '',
      cancelTitle: source.cancelTitle ?? source.dismissTitle,
      autoPlay: String(source.autoPlay ?? settings.autoPlay),
      loop: 'false',
      continuing: String(continuing),
      fullscreen: String(fullscreen),
      advance: String(advance !== undefined),
      previous: String(index > 0),
      next: String(index < playlist.length - 1),
      continuous: String(settings.continuousPlayback),
      // The viewer pages through these itself; builds without it use photoItems.
      mediaItems: JSON.stringify(playlist.map((entry) => ({
        path: entry.path, video: entry.kind === 'video', identity: null,
        resumeMs: resumeFor(videos, entry, settings.resumePlayback),
        favorite: !!entry.identity, cover: !!entry.identity && entry.path.includes('/'),
      }))),
      mediaIndex: String(index),
      ...(source.coverTitle ? { coverTitle: source.coverTitle } : {}),
      ...(source.favoriteTitle ? { favoriteTitle: source.favoriteTitle } : {}),
      ...source.saveOptions,
      ...(current.kind === 'photo' ? {
        // Saved numbers of the neighbours may be stale on SMB, and checking each
        // one would delay opening. Swiping only reads, inside the managed root.
        photoItems: JSON.stringify(photoPlaylistIndices.map((candidate) => ({
          path: playlist[candidate].path, identity: null,
        }))),
        photoIndex: String(photoPlaylistIndices.indexOf(index)),
      } : {}),
    });
    if (result.status !== 'closed') {
      reportDiagnostic('playbackRecord', 'viewerUnavailable');
      source.onFailure?.(await describeOpenFailure(result, current.path, () => observeFile(source.rootId, current.path)));
      return false;
    }
    const paged = result.mediaIndex !== undefined && !!playlist[result.mediaIndex];
    for (const playback of paged ? result.playbacks ?? [] : [{ ...result, index }]) {
      await recordPlayback(db, source.rootId, videos, playlist[playback.index], playback);
    }
    if (paged) index = result.mediaIndex!;
    else if (current.kind === 'photo' && Number.isInteger(result.photoIndex)) {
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
      const shown = playlist[index];
      if (result.action === 'favorite' && shown.identity) {
        return favoriteIndexedEntry(db, source.rootId, shown.path, shown.identity, Date.now());
      }
      return true;
    }
  }
}

type VideoItem = { id: string; relative_path: string; provider_id: string; position_ms: number | null; completed: number | null };
type Videos = ReadonlyMap<string, VideoItem>;

async function readVideoItems(db: SQLiteDatabase, rootId: string, entries: readonly LibraryMedia[]): Promise<Videos> {
  if (!entries.length) return new Map();
  const rows = await db.getAllAsync<VideoItem>(
    `SELECT item.id, item.relative_path, item.provider_id, history.position_ms, history.completed FROM items AS item
     LEFT JOIN playback_histories AS history ON history.item_id = item.id
     WHERE item.root_id = ? AND item.relative_path IN (SELECT value FROM json_each(?))
           AND item.kind = 'video' AND item.state = 'active';`,
    rootId, JSON.stringify(entries.map((entry) => entry.path)),
  );
  return new Map(rows.map((row) => [row.relative_path, row]));
}

function videoItem(videos: Videos, { path, identity, kind }: LibraryMedia) {
  const item = videos.get(path);
  return kind === 'video' && item && sameEntryIdentity(item.provider_id, identity) ? item : null;
}

function resumeFor(videos: Videos, media: LibraryMedia, enabled: boolean) {
  const item = videoItem(videos, media);
  return enabled && item && !item.completed ? item.position_ms ?? 0 : 0;
}

async function recordPlayback(
  db: SQLiteDatabase, rootId: string, videos: Videos, media: LibraryMedia | undefined,
  { positionMs, durationMs, completed }: { positionMs?: number; durationMs?: number; completed?: boolean },
) {
  const item = media ? videoItem(videos, media) : null;
  if (media?.kind !== 'video') return;
  if (!item || typeof positionMs !== 'number') {
    // Why nothing is recorded, without names or values.
    const saved = videos.get(media.path);
    reportDiagnostic('playbackRecord', typeof positionMs !== 'number' ? 'noPosition' : !saved ? 'noIndexRow'
      : !media.identity ? 'noIdentity' : identityDifference(saved.provider_id, media.identity));
    return;
  }
  await db.withExclusiveTransactionAsync(async (tx) => {
    const settings = await readPlaybackSettings(tx);
    const written = await savePlayback(tx, {
      rootId, itemId: item.id, positionMs, durationMs: durationMs ?? null,
      playedAt: Date.now(), completed: completed ?? false, enabled: settings.recordHistory,
    });
    reportDiagnostic('playbackRecord', written ? 'saved' : settings.recordHistory ? 'notWritten' : 'recordingOff');
    if (written) await limitHistory(tx, settings.historyLimit);
  });
  // Reopening in the same viewer session resumes from here.
  item.position_ms = positionMs;
  item.completed = completed ? 1 : 0;
}

async function openOne(
  rootId: string, { path, identity, kind }: LibraryMedia, resume: number, options: Record<string, string>,
) {
  const readable = identity ? await currentIdentity(identity, () => observeFile(rootId, path)) : identity;
  return openScopedMedia(rootId, path, readable, kind === 'video', resume, options);
}
