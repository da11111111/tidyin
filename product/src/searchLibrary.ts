import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import { reportException } from './diagnostics.ts';

export type LibraryMatch = ScannedEntry & {
  parentPath: readonly string[];
  parentDisplayPath?: readonly string[];
};

export async function searchLibrary(
  read: (path: readonly string[]) => Promise<DirectoryListing>,
  rootId: string,
  name: string,
  signal: AbortSignal,
): Promise<{ matches: LibraryMatch[]; partial: boolean }> {
  const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase();
  const term = normalize(name.trim());
  if (!term) return { matches: [], partial: false };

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
      if (normalize(entry.name).includes(term) || normalize(entry.displayName || entry.name).includes(term)) {
        const displayDiffers = displayPath.some((part, index) => part !== path[index]);
        matches.push({ ...entry, parentPath: path, ...(displayDiffers ? { parentDisplayPath: displayPath } : {}) });
      }
      if (entry.kind !== 'folder') continue;
      if (entry.stableIdentity && identities.has(entry.stableIdentity)) {
        partial = true;
        continue;
      }
      if (entry.stableIdentity) identities.add(entry.stableIdentity);
      remaining.push({ path: [...path, entry.name], displayPath: [...displayPath, entry.displayName || entry.name] });
    }
  }
  return { matches, partial: partial || signal.aborted };
}
