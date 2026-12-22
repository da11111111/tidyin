import { useCallback, useEffect, useState, type RefObject } from 'react';
import { useFocusEffect } from 'expo-router';
import type { FlatList } from 'react-native';

/** Long enough for the folder's saved scroll position to be restored first. */
const settleDelay = 300;
const visibleTime = 2500;

/**
 * Brings one entry of an opened folder into view and marks it for a moment.
 * `requested` is the name asked for together with `folder` ('/' for the managed folder).
 */
export function useHighlightedEntry<Item extends { name: string }>({ requested, folder, path, ready, files, columns, listRef }: {
  requested?: string; folder?: string; path: readonly string[]; ready: boolean; files: readonly Item[]; columns: number;
  listRef: RefObject<FlatList<Item> | null>;
}) {
  const [target, setTarget] = useState<{ folder: string; name: string } | null>(null);
  if (requested && folder && (target?.folder !== folder || target.name !== requested)) setTarget({ folder, name: requested });
  useFocusEffect(useCallback(() => () => setTarget(null), []));

  const index = target && ready && (path.join('/') || '/') === target.folder
    ? files.findIndex((file) => file.name === target.name) : -1;
  // A FlatList with columns scrolls by row.
  const row = index < 0 ? -1 : Math.floor(index / columns);
  useEffect(() => {
    if (row < 0) return;
    const scroll = setTimeout(() => listRef.current?.scrollToIndex({ index: row, viewPosition: 0.4, animated: true }), settleDelay);
    const clear = setTimeout(() => setTarget(null), settleDelay + visibleTime);
    return () => { clearTimeout(scroll); clearTimeout(clear); };
  }, [row, listRef]);

  /** A row far down the list is not measured yet: go near it first, then to it. */
  const onScrollToIndexFailed = useCallback((info: { index: number; averageItemLength: number }) => {
    listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
    setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.4, animated: false }), 100);
  }, [listRef]);

  return { highlighted: index < 0 ? null : files[index], onScrollToIndexFailed };
}
