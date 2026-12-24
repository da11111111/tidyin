import { lockedScrollCorrection, updateContextMenuOwners } from './contextMenuScrollLock.ts';

// Coordinates native scroll events, menu locks and deferred position restoration.
export function createLibraryScrollCoordinator() {
  let owners: ReadonlySet<symbol> = new Set();
  let lockedOffset: number | null = null;
  let lastOffset: number | null = null;
  let layout = '';
  let restoreGeneration = 0;
  let pending: { generation: number; offset: number } | null = null;
  const offsets = new Map<string, number>();
  const geometryRevision = { current: 0 };

  return {
    geometryRevision,
    setMenuOwner(owner: symbol, open: boolean) {
      const next = updateContextMenuOwners(owners, owner, open);
      if (next === owners) return null;
      const firstLock = owners.size === 0 && next.size > 0;
      owners = next;
      // Without a known position there is nothing to hold; scrolling is disabled while a menu is open anyway.
      if (firstLock) lockedOffset = lastOffset;
      else if (owners.size === 0) lockedOffset = null;
      return { owners, firstLock, lockedOffset };
    },
    get lockedOffset() { return lockedOffset; },
    get lastOffset() { return lastOffset; },
    get pendingRestore() { return pending; },
    /** A new native list starts elsewhere; the old position no longer describes it. */
    resetPosition() { lastOffset = null; },
    /** Position reported when a drag or momentum ends, in case scroll events did not arrive. */
    settle(path: readonly string[], offset: number) {
      if (lockedOffset !== null || pending !== null) return;
      if (lastOffset !== offset) { lastOffset = offset; ++geometryRevision.current; }
      offsets.set(JSON.stringify(path), offset);
    },
    updateLayout(next: string) {
      if (layout !== next) { layout = next; ++geometryRevision.current; }
    },
    scroll(path: readonly string[], offset: number) {
      if (lockedOffset !== null) return lockedScrollCorrection(offset, lockedOffset);
      if (lastOffset !== offset) { lastOffset = offset; ++geometryRevision.current; }
      if (pending === null) offsets.set(JSON.stringify(path), offset);
      return null;
    },
    clearPositions() { offsets.clear(); pending = null; },
    /** The finger takes over: a position still waiting to be restored must not pull the list back. */
    cancelRestore() { pending = null; },
    queuePosition(path: readonly string[]) {
      pending = { generation: ++restoreGeneration, offset: offsets.get(JSON.stringify(path)) ?? 0 };
    },
    isPendingRestore(request: { generation: number; offset: number }) { return pending === request; },
    finishRestore(request: { generation: number; offset: number }) {
      if (pending !== request) return false;
      pending = null;
      return true;
    },
    /** The list was moved to the saved position. It may report no scroll event for it, so a menu
     * opened next would otherwise hold where the list was before. */
    restored(request: { generation: number; offset: number }) {
      if (pending !== request) return;
      pending = null;
      if (lastOffset !== request.offset) { lastOffset = request.offset; ++geometryRevision.current; }
    },
  };
}
