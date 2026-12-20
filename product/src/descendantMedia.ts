import { listVisible, type ListingOrder } from './libraryOrder.ts';
import { reportException } from './diagnostics.ts';
import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';

export type VisibleMedia = ScannedEntry & { parentPath: readonly string[]; parentDisplayPath?: readonly string[] };

export async function* descendantMedia(
  readDirectory: (path: readonly string[]) => Promise<DirectoryListing>,
  scope: { rootId: string; path: readonly string[] },
  order: ListingOrder,
  signal: AbortSignal,
): AsyncGenerator<{ entries: VisibleMedia[]; partial: boolean }> {
  if (scope.path.length === 0 || signal.aborted) return;

  type Frame = { parentPath: readonly string[]; displayPath: readonly string[]; items: readonly ScannedEntry[]; next: number };
  let partial = false;
  const seenFolders = new Set<string>();
  const pending: VisibleMedia[] = [];
  const stack: Frame[] = [];
  async function enter(parentPath: readonly string[], displayPath: readonly string[]): Promise<boolean> {
    const listing = await readDirectory(parentPath).catch((error): DirectoryListing => {
      reportException('descendantMedia', 'readDirectory', error);
      return { status: 'incomplete' };
    });
    if (signal.aborted) return false;
    if (listing.status === 'complete' && listing.rootId !== scope.rootId) {
      throw new Error('The selected folder changed during the scan');
    }
    if (listing.status !== 'complete') partial = true;
    else {
      if (listing.partial) partial = true;
      stack.push({ parentPath, displayPath, items: listVisible(listing.entries, '', order, 'all'), next: 0 });
    }
    return true;
  }

  if (!await enter(scope.path, scope.path)) return;
  while (stack.length && !signal.aborted) {
    const frame = stack[stack.length - 1];
    const item = frame.items[frame.next++];
    if (!item) {
      stack.pop();
      continue;
    }
    if (item.kind === 'folder') {
      if (pending.length) yield { entries: pending.splice(0), partial };
      if (signal.aborted) return;
      if (item.stableIdentity && seenFolders.has(item.stableIdentity)) {
        partial = true;
        continue;
      }
      if (item.stableIdentity) seenFolders.add(item.stableIdentity);
      if (!await enter([...frame.parentPath, item.name], [...frame.displayPath, item.displayName || item.name])) return;
    } else if (item.kind === 'photo' || item.kind === 'video') {
      const displayDiffers = frame.displayPath.some((part, index) => part !== frame.parentPath[index]);
      pending.push({ ...item, parentPath: frame.parentPath, ...(displayDiffers ? { parentDisplayPath: frame.displayPath } : {}) });
      if (pending.length >= 64) yield { entries: pending.splice(0), partial };
    }
  }
  if (!signal.aborted && (pending.length || partial)) yield { entries: pending, partial };
}
