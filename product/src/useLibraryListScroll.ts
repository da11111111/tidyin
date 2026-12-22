import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { FlatList, HostInstance, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import { createLibraryScrollCoordinator } from './libraryScrollCoordinator';
import { traceLibraryEvent } from './libraryInteractionTrace';
import { createPendingLibraryPress } from './pendingLibraryPress';

// Owns list geometry, position restoration and the scroll locks held by menus.
export function useLibraryListScroll<Item>() {
  const listRef = useRef<FlatList<Item>>(null);
  const listViewportRef = useRef<HostInstance>(null);
  const [scroll] = useState(createLibraryScrollCoordinator);
  const [pendingPresses] = useState(createPendingLibraryPress);
  const [restoreVersion, setRestoreVersion] = useState(0);
  const [menuOwners, setMenuOwners] = useState<ReadonlySet<symbol>>(() => new Set());
  const [previewIndex, setActivePreviewIndex] = useState<number | null>(null);
  const [visibleIndices, setVisibleIndices] = useState<ReadonlySet<number>>(() => new Set());
  const [viewabilityConfig] = useState(() => ({ itemVisiblePercentThreshold: 1 }));
  const dragging = useRef(false);
  const lastScrollSample = useRef<{ at: number; offset: number } | null>(null);

  const setContextMenuOpen = useCallback((owner: symbol, open: boolean) => {
    const change = scroll.setMenuOwner(owner, open);
    if (!change) return;
    if (change.firstLock && change.lockedOffset !== null) {
      listRef.current?.scrollToOffset({ offset: change.lockedOffset, animated: false });
    }
    traceLibraryEvent('listLock', { locked: change.owners.size > 0, count: change.owners.size,
      lockedOffset: change.lockedOffset ?? undefined, active: change.owners.size > 0,
      revision: scroll.geometryRevision.current });
    setMenuOwners(change.owners);
  }, [scroll]);

  const contextMenuOpen = menuOwners.size > 0;
  useLayoutEffect(() => {
    if (contextMenuOpen && scroll.lockedOffset !== null) {
      listRef.current?.scrollToOffset({ offset: scroll.lockedOffset, animated: false });
    }
  }, [contextMenuOpen, scroll]);

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
    const next = new Set(viewableItems.flatMap(({ index }) => index == null ? [] : [index]));
    const indices = [...next].sort((left, right) => left - right);
    traceLibraryEvent('listVisible', { count: indices.length, first: indices[0], last: indices.at(-1),
      visible: indices.length > 0, locked: scroll.lockedOffset !== null, revision: scroll.geometryRevision.current });
    setVisibleIndices((previous) => previous.size === next.size && [...next].every((index) => previous.has(index))
      ? previous : next);
  }, [scroll]);
  const setPreviewLayer = useCallback((index: number, active: boolean) => {
    setActivePreviewIndex((current) => active ? index : current === index ? null : current);
  }, []);

  const onListLayout = useCallback((event: LayoutChangeEvent) => {
    const { x, y, width, height } = event.nativeEvent.layout;
    scroll.updateLayout([x, y, width, height].join(','));
    traceLibraryEvent('listLayout', { x, y, width, height, revision: scroll.geometryRevision.current,
      active: true, locked: scroll.lockedOffset !== null });
  }, [scroll]);

  const onListScroll = useCallback((path: readonly string[], event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = event.nativeEvent.contentOffset.y;
    const previous = scroll.lastOffset;
    const correction = scroll.scroll(path, offset);
    if (previous === null ? offset !== 0 : offset !== previous) pendingPresses.cancelPending();
    if (correction !== null) {
      traceLibraryEvent('scrollCorrection', { offset, lockedOffset: correction, previous: previous ?? undefined,
        locked: true, revision: scroll.geometryRevision.current, dragging: dragging.current });
      listRef.current?.scrollToOffset({ offset: correction, animated: false });
    }

    const now = performance.now();
    const sample = lastScrollSample.current;
    if (!sample || Math.abs(offset - sample.offset) >= 24 || now - sample.at >= 120) {
      lastScrollSample.current = { at: now, offset };
      traceLibraryEvent('listScrollSample', { offset, previous: previous ?? undefined,
        locked: scroll.lockedOffset !== null, dragging: dragging.current, revision: scroll.geometryRevision.current });
    }
  }, [pendingPresses, scroll]);

  const onListScrollBeginDrag = useCallback(() => {
    dragging.current = true;
    pendingPresses.cancelPending();
    scroll.cancelRestore();
    const offset = scroll.lastOffset;
    traceLibraryEvent('listScrollBegin', { offset: offset ?? undefined, locked: scroll.lockedOffset !== null,
      active: true, dragging: true, revision: scroll.geometryRevision.current });
  }, [pendingPresses, scroll]);
  const onListScrollEndDrag = useCallback(() => {
    dragging.current = false;
    traceLibraryEvent('listScrollEnd', { offset: scroll.lastOffset ?? undefined, locked: scroll.lockedOffset !== null,
      dragging: true, active: false, revision: scroll.geometryRevision.current });
  }, [scroll]);
  const onListMomentumScrollBegin = useCallback(() => {
    dragging.current = true;
    traceLibraryEvent('listScrollBegin', { offset: scroll.lastOffset ?? undefined, dragging: false,
      revision: scroll.geometryRevision.current, active: true, locked: scroll.lockedOffset !== null });
  }, [scroll]);
  const onListMomentumScrollEnd = useCallback(() => {
    dragging.current = false;
    traceLibraryEvent('listScrollEnd', { offset: scroll.lastOffset ?? undefined, locked: scroll.lockedOffset !== null,
      dragging: false, active: false, revision: scroll.geometryRevision.current });
  }, [scroll]);

  const resetScrollPosition = useCallback(() => { scroll.resetPosition(); }, [scroll]);
  const settleScrollPosition = useCallback((path: readonly string[], event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scroll.settle(path, event.nativeEvent.contentOffset.y);
  }, [scroll]);
  const clearScrollPositions = useCallback(() => { scroll.clearPositions(); }, [scroll]);
  const queueScrollPosition = useCallback((path: readonly string[]) => {
    scroll.queuePosition(path);
    traceLibraryEvent('listRestore', { targetY: scroll.pendingRestore?.offset, active: true,
      locked: scroll.lockedOffset !== null, revision: scroll.geometryRevision.current });
    setRestoreVersion((version) => version + 1);
  }, [scroll]);
  const restoreScrollPosition = useCallback(() => {
    const request = scroll.pendingRestore;
    if (!request) return;
    const frame = requestAnimationFrame(() => {
      if (!scroll.isPendingRestore(request)) return;
      // Asked for while the list is already being moved.
      if (dragging.current) { scroll.finishRestore(request); return; }
      listRef.current?.scrollToOffset({ offset: request.offset, animated: false });
      traceLibraryEvent('listRestore', { offset: request.offset, targetY: request.offset, active: false,
        locked: scroll.lockedOffset !== null, revision: scroll.geometryRevision.current });
      scroll.finishRestore(request);
    });
    return () => cancelAnimationFrame(frame);
  }, [scroll]);
  const isScrollLocked = useCallback(() => scroll.lockedOffset !== null, [scroll]);

  return {
    listRef, listViewportRef, listGeometryRevision: scroll.geometryRevision,
    contextMenuOpen, setContextMenuOpen, isScrollLocked,
    previewIndex, visibleIndices, viewabilityConfig, onViewableItemsChanged, setPreviewLayer,
    onListLayout, onListScroll, onListScrollBeginDrag, onListScrollEndDrag, onListMomentumScrollBegin, onListMomentumScrollEnd,
    pendingPresses, resetScrollPosition, settleScrollPosition, clearScrollPositions, queueScrollPosition, restoreScrollPosition, restoreVersion,
  };
}
