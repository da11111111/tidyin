import type { DirectoryListing } from './rootFiles';
import { isReservedTrashPath } from './trashPaths.ts';
import { reportException } from './diagnostics.ts';

type CompleteListing = Extract<DirectoryListing, { status: 'complete' }>;
type IndexedDirectory = { listing: DirectoryListing; indexed: boolean; recoveryPending: boolean };

/** The same selection workflow is used from Settings and the Library. */
export async function optimizeSelection<T extends IndexedDirectory>(
  read: (path: readonly string[], rootId?: string) => Promise<T>,
  signal: AbortSignal,
  onProgress: (completed: number) => void,
): Promise<{ root: T; complete: boolean }> {
  if (signal.aborted) throw new Error('Folder optimization cancelled');
  const root = await read([]);
  if (signal.aborted) throw new Error('Folder optimization cancelled');
  if (root.listing.status !== 'complete' || !root.indexed || root.listing.partial || root.recoveryPending) {
    return { root, complete: false };
  }
  const rootId = root.listing.rootId;
  const complete = await optimizeDescendants(root.listing, (path) => read(path, rootId), signal, onProgress);
  return { root, complete };
}

/** Index each discovered folder once. A partial listing cannot establish a complete index. */
export async function optimizeDescendants(
  root: CompleteListing,
  read: (path: readonly string[]) => Promise<IndexedDirectory>,
  signal: AbortSignal,
  onProgress: (completed: number) => void,
): Promise<boolean> {
  const queue: string[][] = [];
  const identities = new Set<string>();
  let complete = !root.partial;
  const enqueue = (listing: CompleteListing, parent: readonly string[]) => {
    for (const entry of listing.entries) {
      if (entry.kind !== 'folder') continue;
      const path = [...parent, entry.name];
      if (isReservedTrashPath(path)) continue;
      if (!entry.stableIdentity) { complete = false; continue; }
      if (identities.has(entry.stableIdentity)) continue;
      identities.add(entry.stableIdentity);
      queue.push(path);
    }
  };
  enqueue(root, []);
  for (let index = 0; index < queue.length; index++) {
    if (signal.aborted) throw new Error('Folder optimization cancelled');
    const path = queue[index];
    let result: IndexedDirectory;
    try { result = await read(path); }
    catch (error) {
      if (signal.aborted) throw error;
      reportException('folderOptimization', 'indexDescendant', error);
      complete = false;
      onProgress(index + 1);
      continue;
    }
    if (signal.aborted) throw new Error('Folder optimization cancelled');
    if (result.listing.status !== 'complete' || result.listing.rootId !== root.rootId) {
      complete = false;
    } else {
      if (!result.indexed || result.listing.partial || result.recoveryPending) complete = false;
      else enqueue(result.listing, path);
    }
    onProgress(index + 1);
  }
  return complete;
}
