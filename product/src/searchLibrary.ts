import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import { reportException } from './diagnostics.ts';

export type LibraryMatch = ScannedEntry & {
  parentPath: readonly string[];
  parentDisplayPath?: readonly string[];
};

/** Without a file number (a share) equal identities only mean the same creation second. */
const unnumbered = (identity: string) => /^folder:\d+:0:/.test(identity);
/** Ends a folder loop that identities alone cannot reveal. */
const maximumDepth = 64;

async function walkLibrary(
  read: (path: readonly string[]) => Promise<DirectoryListing>,
  rootId: string,
  accepts: (entry: ScannedEntry) => boolean,
  signal: AbortSignal,
): Promise<{ matches: LibraryMatch[]; partial: boolean }> {

  const remaining: { path: string[]; displayPath: string[] }[] = [{ path: [], displayPath: [] }];
  const identities = new Set<string>();
  const matches: LibraryMatch[] = [];
  let partial = false;
  while (remaining.length && !signal.aborted) {
    const { path, displayPath } = remaining.pop()!;
    const listing = await read(path).catch((error): DirectoryListing => {
      reportException('searchLibrary', 'readDirectory', error);
      return { status: 'incomplete' };
    });
    if (signal.aborted) break;
    if (listing.status === 'complete' && listing.rootId !== rootId) {
      // Never return results from a previous selection after a root switch.
      return { matches: [], partial: true };
    }
    if (listing.status !== 'complete') {
      partial = true;
      continue;
    }
    if (listing.partial) partial = true;
    for (const entry of listing.entries) {
      if (accepts(entry)) {
        const displayDiffers = displayPath.some((part, index) => part !== path[index]);
        matches.push({ ...entry, parentPath: path, ...(displayDiffers ? { parentDisplayPath: displayPath } : {}) });
      }
      if (entry.kind !== 'folder') continue;
      if (entry.stableIdentity && !unnumbered(entry.stableIdentity)) {
        if (identities.has(entry.stableIdentity)) {
          partial = true;
          continue;
        }
        identities.add(entry.stableIdentity);
      }
      if (path.length >= maximumDepth) {
        partial = true;
        continue;
      }
      remaining.push({ path: [...path, entry.name], displayPath: [...displayPath, entry.displayName || entry.name] });
    }
  }
  return { matches, partial: partial || signal.aborted };
}

export async function searchLibrary(
  read: (path: readonly string[]) => Promise<DirectoryListing>,
  rootId: string,
  name: string,
  signal: AbortSignal,
): Promise<{ matches: LibraryMatch[]; partial: boolean }> {
  const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase();
  const term = normalize(name.trim());
  if (!term) return { matches: [], partial: false };
  return walkLibrary(read, rootId, (entry) => normalize(entry.name).includes(term)
    || normalize(entry.displayName || entry.name).includes(term), signal);
}

/** Every entry below the start, for a search that filters as the user types. */
export function collectLibrary(
  read: (path: readonly string[]) => Promise<DirectoryListing>,
  rootId: string,
  signal: AbortSignal,
) {
  return walkLibrary(read, rootId, () => true, signal);
}
