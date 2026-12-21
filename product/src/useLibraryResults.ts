import { useEffect, useMemo, useRef, useState } from 'react';
import { directoryBackgroundRefresh } from './directoryBackgroundRefresh';
import type { SQLiteDatabase } from 'expo-sqlite';
import { reportException } from './diagnostics';
import { readIndexedDirectory } from './directorySnapshot';
import { descendantMedia, type VisibleMedia } from './descendantMedia';
import { filterVisible, listVisible, type ListingOrder } from './libraryOrder';
import type { DirectoryListing } from './rootFiles';
import type { FileKind, ScannedEntry } from './scanPlan';
import { searchLibrary, type LibraryMatch } from './searchLibrary';
import { selectionPath, type MoveSelection } from './moveSelection';
import type { ZipSelection } from './zipSelection';
import type { useLabels } from './labels';

type ResultsContext = {
  db: SQLiteDatabase;
  path: readonly string[];
  listing: DirectoryListing;
  indexed: boolean;
  moving: readonly MoveSelection[] | null;
  selected: readonly ZipSelection[] | null;
  inFlight: { current: boolean };
  text: ReturnType<typeof useLabels>;
  setNotice: (value: string) => void;
};

type ExpandedListing = {
  source: DirectoryListing;
  order: ListingOrder;
  entries: VisibleMedia[];
  editable: ReadonlySet<string>;
  partial: boolean;
  complete: boolean;
};

export function useLibraryResults({ db, path, listing, indexed, moving, selected, inFlight: inFlightRef, text, setNotice }: ResultsContext) {
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [globalMatches, setGlobalMatches] = useState<LibraryMatch[] | null>(null);
  const [searching, setSearching] = useState(false);
  const search = useRef<AbortController | null>(null);
  const [filter, setFilter] = useState<FileKind | 'all'>('all');
  const [order, setOrder] = useState<ListingOrder>({ field: 'addedAt', descending: true, foldersFirst: true });
  const [showDescendants, setShowDescendants] = useState(false);
  const [expanded, setExpanded] = useState<ExpandedListing | null>(null);
  const expand = showDescendants && path.length > 0 && !moving && !globalMatches;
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
      : listVisible<ScannedEntry | LibraryMatch>(globalMatches ?? listing.entries, query, order,
        moving ? 'folder' : filter).filter((item) => {
          if (!moving) return true;
          const parent = 'parentPath' in item ? item.parentPath : path;
          const address = [...parent, item.name].join('/');
          return !moving.some((source) => address === selectionPath(source) || address.startsWith(selectionPath(source) + '/'));
        })
    : [], [listing, query, order, filter, globalMatches, moving, expand, currentTree, path]);

  function searchRoot() {
    if (inFlightRef.current || (!moving && selected) || listing.status !== 'complete' || !query.trim()) return;
    directoryBackgroundRefresh.cancel();
    inFlightRef.current = true;
    const controller = new AbortController();
    search.current = controller;
    setSearching(true);
    setNotice('');
    setGlobalMatches(null);
    void searchLibrary((folder) => readIndexedDirectory(db, listing.rootId, folder), listing.rootId, query, controller.signal)
      .then(({ matches, partial }) => {
        if (!controller.signal.aborted) {
          setGlobalMatches(matches);
          if (partial) setNotice(text.searchPartial);
        }
      })
      .catch((error) => { reportException('index', 'search', error); setNotice(text.folderUnavailable); })
      .finally(() => {
        search.current = null;
        inFlightRef.current = false;
        setSearching(false);
      });
  }

  return { query, setQuery, searchOpen, setSearchOpen, globalMatches, setGlobalMatches, searching, search,
    filter, setFilter, order, setOrder, showDescendants, setShowDescendants, setExpanded,
    expand, currentTree, expanding, files, searchRoot };
}
