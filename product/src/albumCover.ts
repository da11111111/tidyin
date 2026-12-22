import type { readDirectory } from './rootFiles';
import type { ScannedEntry } from './scanPlan';

type CoverEntry = {
  id: string;
  name: string;
  kind: 'folder' | 'photo' | 'video' | 'archive' | 'other';
};

function chooseDirectCover<T extends { name: string; kind: string }>(entries: readonly T[]): T | undefined {
  return entries.find(({ kind }) => kind === 'photo');
}

const byName = <T extends { name: string }>(entries: readonly T[]) =>
  [...entries].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

/** Generate the thumbnail that this folder's own photos would provide. A cover
 * borrowed from a subfolder is that subfolder's own cover, so doing this for
 * every folder prepares all automatic covers. */
export async function prepareFolderCover(
  rootId: string, folder: readonly string[], entries: readonly ScannedEntry[],
  load: (rootId: string, path: string, identity: string, video: boolean, timeMs: number,
    modifiedAt?: number | null, sizeBytes?: number | null) => Promise<unknown>,
) {
  const item = chooseDirectCover(byName(entries));
  if (!item?.stableIdentity) return;
  await load(rootId, [...folder, item.name].join('/'), item.stableIdentity, false, 0, item.modifiedAt, item.sizeBytes);
}

export function chooseAutomaticCover(
  folderId: string,
  children: (id: string) => readonly CoverEntry[],
): CoverEntry | undefined {
  const queue = [folderId];
  const seen = new Set(queue);
  for (let index = 0; index < queue.length; index++) {
    const contents = children(queue[index]);
    const cover = chooseDirectCover(contents);
    if (cover) return cover;
    for (const child of contents) {
      if (child.kind === 'folder' && !seen.has(child.id)) {
        seen.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return undefined;
}

export async function readAlbum(
  read: typeof readDirectory,
  rootId: string, folder: string[], signal: AbortSignal, publishCounts: (photos: number, videos: number) => void,
  countsOnly = false,
): Promise<{ parent: string[]; item: ScannedEntry } | undefined> {
  const folders = [folder];
  for (let index = 0; index < folders.length && !signal.aborted; index++) {
    const parent = folders[index];
    const listing = await read(parent);
    if (signal.aborted || listing.status !== 'complete' || listing.rootId !== rootId) continue;
    const entries = byName(listing.entries);
    if (index === 0) {
      if (!listing.partial) {
        let photos = 0;
        let videos = 0;
        for (const entry of entries) {
          if (entry.kind === 'photo') photos++;
          if (entry.kind === 'video') videos++;
        }
        publishCounts(photos, videos);
      }
      if (countsOnly) return undefined;
    }
    const item = chooseDirectCover(entries);
    if (item) return { parent, item };
    for (const child of entries) {
      if (child.kind === 'folder') folders.push([...parent, child.name]);
    }
  }
  return undefined;
}
