import { useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import type { SQLiteDatabase } from 'expo-sqlite';
import { reportException } from './diagnostics';
import { readIndexedDirectory } from './directorySnapshot';
import { descendantMedia, type VisibleMedia } from './descendantMedia';
import { filterVisible, listVisible, type ListingOrder } from './libraryOrder';
import { defaultLibraryView, readLibraryView, saveLibraryView } from './libraryViewSettings';
import type { DirectoryListing } from './rootFiles';
import type { FileKind, ScannedEntry } from './scanPlan';
import { isLeaving, withNewNames } from './hideEntries';
import type { LibraryMatch } from './searchLibrary';
import { searchIndexedBelow } from './searchFolders';

type ResultsContext = {
  db: SQLiteDatabase;
  path: readonly string[];
  listing: DirectoryListing;
  indexed: boolean;
  /** Being moved or deleted: not shown while that runs. */
  leavingPaths: ReadonlySet<string> | null;
  /** The new names of entries whose rename is still to be done. */
  renaming: ReadonlyMap<string, string> | null;
};

type ExpandedListing = {
  source: DirectoryListing;
  order: ListingOrder;
  entries: VisibleMedia[];
  editable: ReadonlySet<string>;
  partial: boolean;
  complete: boolean;
};

// While the files below a folder are being read.
const redrawEvery = 200;

export function useLibraryResults({ db, path, listing, indexed, leavingPaths, renaming }: ResultsContext) {
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filter, setFilter] = useState<FileKind | 'all'>('all');
  const [order, setOrder] = useState<ListingOrder>(defaultLibraryView.order);
  // What the user chose is kept. A temporary reset, to show a moved item, is not.
  const chosen = useRef({ ...defaultLibraryView, touched: false });
  useEffect(() => {
    let active = true;
    void readLibraryView(db).then((view) => {
      if (!active || chosen.current.touched) return;
      chosen.current = { ...view, touched: false };
      setFilter(view.filter);
      setOrder(view.order);
    }).catch((error) => { reportException('index', 'readView', error); });
    return () => { active = false; };
  }, [db]);
  function keep(next: Partial<typeof defaultLibraryView>) {
    chosen.current = { ...chosen.current, ...next, touched: true };
    void saveLibraryView(db, chosen.current).catch((error) => { reportException('index', 'saveView', error); });
  }
  function chooseFilter(next: FileKind | 'all') { setFilter(next); keep({ filter: next }); }
  function chooseOrder(action: SetStateAction<ListingOrder>) {
    const next = typeof action === 'function' ? action(chosen.current.order) : action;
    setOrder(next);
    keep({ order: next });
  }
  const [showDescendants, setShowDescendants] = useState(false);
  const [expanded, setExpanded] = useState<ExpandedListing | null>(null);
  const expand = showDescendants && path.length > 0;
  const currentTree = expand && expanded?.source === listing && expanded.order === order ? expanded : null;
  const expanding = expand && !currentTree?.complete;
  // A search also looks below the folder. The levels are read once; typing only filters them.
  const searching = searchOpen && !!query.trim() && !expand && indexed;
  const [below, setBelow] = useState<{ source: DirectoryListing; entries: LibraryMatch[]; partial: boolean } | null>(null);
  const found = searching && below?.source === listing ? below : null;
  const searchingBelow = searching && !found;

  useEffect(() => {
    if (!searching || listing.status !== 'complete') return;
    const controller = new AbortController();
    const { signal } = controller;
    const source = listing;
    void searchIndexedBelow(db, source.rootId, path).then((entries) => {
      if (!signal.aborted) setBelow({ source, partial: false, entries });
    }).catch((error) => { reportException('index', 'searchBelow', error); });
    return () => { controller.abort(); };
  }, [db, searching, listing, path]);

  useEffect(() => {
    if (!expand || listing.status !== 'complete') return;
    const controller = new AbortController();
    const { signal } = controller;
    const editable = new Set<string>();
    if (indexed) editable.add(path.join('/'));
    async function scan(source: Extract<DirectoryListing, { status: 'complete' }>) {
      let entries: VisibleMedia[] = [];
      let partial = false;
      let drawn = 0;
      // Each redraw goes through everything found so far, so batches are gathered for a moment.
      const publish = (complete: boolean) => {
        if (signal.aborted || (!complete && Date.now() - drawn < redrawEvery)) return;
        drawn = Date.now();
        setExpanded({ source, order, entries, partial, complete, editable: new Set(editable) });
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

  const visible = useMemo(() => {
    if (listing.status !== 'complete') return [];
    const named = <T extends ScannedEntry | LibraryMatch>(entries: readonly T[]) => withNewNames(entries, path, renaming);
    return expand ? filterVisible(named(currentTree?.entries ?? []), query, filter)
      : listVisible<ScannedEntry | LibraryMatch>(named(found?.entries ?? listing.entries), query, order, filter);
  }, [listing, query, order, filter, expand, currentTree, found, path, renaming]);
  const files = useMemo(() => !leavingPaths ? visible : visible.filter((item) =>
    !isLeaving(leavingPaths, [...('parentPath' in item ? item.parentPath : path), item.name])),
  [visible, leavingPaths, path]);

  return { query, setQuery, searchOpen, setSearchOpen, 
    filter, setFilter, chooseFilter, order, chooseOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files, searchingBelow, searchPartial: !!found?.partial };
}
