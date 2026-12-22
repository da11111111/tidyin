import { useEffect, useMemo, useState } from 'react';
import type { SQLiteDatabase } from 'expo-sqlite';
import { reportException } from './diagnostics';
import { readIndexedDirectory } from './directorySnapshot';
import { descendantMedia, type VisibleMedia } from './descendantMedia';
import { filterVisible, listVisible, type ListingOrder } from './libraryOrder';
import type { DirectoryListing } from './rootFiles';
import type { FileKind, ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import { selectionPath, type MoveSelection } from './moveSelection';

type ResultsContext = {
  db: SQLiteDatabase;
  path: readonly string[];
  listing: DirectoryListing;
  indexed: boolean;
  moving: readonly MoveSelection[] | null;
};

type ExpandedListing = {
  source: DirectoryListing;
  order: ListingOrder;
  entries: VisibleMedia[];
  editable: ReadonlySet<string>;
  partial: boolean;
  complete: boolean;
};

export function useLibraryResults({ db, path, listing, indexed, moving }: ResultsContext) {
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filter, setFilter] = useState<FileKind | 'all'>('all');
  const [order, setOrder] = useState<ListingOrder>({ field: 'addedAt', descending: true, foldersFirst: true });
  const [showDescendants, setShowDescendants] = useState(false);
  const [expanded, setExpanded] = useState<ExpandedListing | null>(null);
  const expand = showDescendants && path.length > 0 && !moving;
  const currentTree = expand && expanded?.source === listing && expanded.order === order ? expanded : null;
  const expanding = expand && !currentTree?.complete;

  useEffect(() => {
    if (!expand || listing.status !== 'complete') return;
    const controller = new AbortController();
    const { signal } = controller;
    const editable = new Set<string>();
    if (indexed) editable.add(path.join('/'));
    async function scan(source: Extract<DirectoryListing, { status: 'complete' }>) {
      let entries: VisibleMedia[] = [];
      let partial = false;
      const publish = (complete: boolean) => {
        if (!signal.aborted) setExpanded({ source, order, entries, partial, complete, editable: new Set(editable) });
      };
      try {
        for await (const batch of descendantMedia(async (folderPath) => {
          if (folderPath.length === path.length) return source;
          if (!indexed) return { status: 'incomplete' };
          const result = await readIndexedDirectory(db, source.rootId, folderPath);
          if (result.status === 'complete') editable.add(folderPath.join('/'));
          return result;
        }, { rootId: source.rootId, path }, order, signal)) {
          entries = [...entries, ...batch.entries];
          partial ||= batch.partial;
          publish(false);
        }
      } catch (error) { reportException('index', 'expand', error);
        entries = [];
        editable.clear();
        partial = true;
      } finally {
        publish(true);
      }
    }
    void scan(listing);
    return () => { controller.abort(); };
  }, [db, expand, indexed, listing, order, path]);

  const files = useMemo(() => listing.status === 'complete'
    ? expand ? filterVisible(currentTree?.entries ?? [], query, filter)
      : listVisible<ScannedEntry | LibraryMatch>(listing.entries, query, order,
        moving ? 'folder' : filter).filter((item) => {
          if (!moving) return true;
          const parent = 'parentPath' in item ? item.parentPath : path;
          const address = [...parent, item.name].join('/');
          return !moving.some((source) => address === selectionPath(source) || address.startsWith(selectionPath(source) + '/'));
        })
    : [], [listing, query, order, filter, moving, expand, currentTree, path]);

  return { query, setQuery, searchOpen, setSearchOpen, 
    filter, setFilter, order, setOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files };
}
