import { readAlbum } from './albumCover.ts';
import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';

/** A copied tree can be large; the next folder scan saves whatever is left. */
const readsPerFolder = 20;

/** A cover is only ever made from saved contents, so a folder that has just
 * appeared has none. Save as much of it as finding its cover takes. */
export async function coverNewFolders({ rootId, path, entries, signal, saved, read, ready, failed,
  known = async (target) => !!await saved(target) }: {
  rootId: string;
  path: readonly string[];
  entries: readonly ScannedEntry[];
  signal: AbortSignal;
  saved: (path: readonly string[]) => Promise<DirectoryListing | null>;
  /** Whether it has been saved, without reading what is in it. */
  known?: (path: readonly string[]) => Promise<boolean>;
  /** Reads a folder and saves it. */
  read: (path: readonly string[]) => Promise<DirectoryListing>;
  /** New contents were saved below this folder. */
  ready: () => void;
  failed: (error: unknown) => void;
}) {
  for (const entry of entries) {
    if (signal.aborted) return;
    if (entry.kind !== 'folder') continue;
    const folder = [...path, entry.name];
    let reads = 0;
    try {
      if (await known(folder)) continue;
      await readAlbum(async (target) => {
        const known = await saved(target);
        if (known) return known;
        if (signal.aborted || reads >= readsPerFolder) return { status: 'incomplete' as const };
        reads++;
        return read(target);
      }, rootId, folder, signal, () => {});
    } catch (error) {
      if (!signal.aborted) failed(error);
    }
    if (reads && !signal.aborted) ready();
  }
}
