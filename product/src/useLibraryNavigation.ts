import { beginLibraryInterval } from './libraryInteractionTrace';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFocusEffect, type useRouter } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';

import { beginFolderSelectionMeasurement, cancelFolderSelectionMeasurement, finishFolderSelectionMeasurement } from './folderSelectionPerformance';
import { rememberDirectory, restoreDirectory } from './directoryRestore';
import { readAndIndex, refreshCachedDirectory } from './libraryRefresh';
import { createDirectoryRequestLifetime } from './directoryRequestLifetime';
import { createDirectoryVisitCache, matchesDirectoryVisit, sameListing } from './directoryVisitCache';
import { createDirectoryDisplayRestoration } from './directoryDisplayRestoration';
import { reportException } from './diagnostics';
import { onLibraryChanged, takeLibraryChanged } from './libraryChanged';
import { waitForFileQueue } from './fileQueue';
import { sameEntryIdentity } from './fileIdentity.ts';
import { activeRootId, observeFile, selectRoot, watchDirectoryProgress, type DirectoryListing } from './rootFiles';
import { directorySwipeTarget, recordDirectoryVisit, sameDirectory, type DirectoryHistory } from './directoryNavigation';
import { failureText, type OpenFailure } from './openFailure';
import { openLibraryMedia, type LibraryMediaSession } from './openLibraryMedia';
import { readDirectorySnapshot, readDirectorySnapshotIdentity } from './directorySnapshot';
import { coverNewFolders } from './newFolderCovers';
import { retryDirectoryPreviews } from './previewCache';
import type { OptimizationProgress } from './FolderOptimizationModal';
import { directoryVisitEpoch } from './directoryVisitEpoch';
import { directoryBackgroundRefresh, shouldRefreshSelectedRoot } from './directoryBackgroundRefresh';
import { reconcileCoverVisit, subscribeCoverReplacements } from './coverNavigation';
import { openFolder, pickFolder } from './selectFolder';
import { adTrigger } from './monetization';
import { folderScan, optimizeSelectedDirectory, resumeFolderScan, reuseSelectedDirectory } from './optimizeSelectedDirectory';
import type { GridColumns } from './LibraryGridPopover';
import type { useLabels } from './labels';

type NavigationOptions = {
  db: SQLiteDatabase;
  router: ReturnType<typeof useRouter>;
  params: { rootChanged?: string; savedFolder?: string; optimizationIncomplete?: string; openFolder?: string; returnTo?: string };
  focused: boolean;
  text: ReturnType<typeof useLabels>;
  inFlightRef: { current: boolean };
  setNotice: (value: string) => void;
  beginDisplayMeasurement: (stage: string, path: readonly string[], columns?: GridColumns) => void;
  clearScrollPositions: () => void;
  queueScrollPosition: (path: readonly string[]) => void;
  isScrollLocked: () => boolean;
  resetImports: () => void;
  startSelection: () => void;
  clearResults: () => void;
};

export function partialAccessFor(result: { listing: DirectoryListing; partialOperable?: ReadonlySet<string> }) {
  return result.listing.status === 'complete' && result.listing.partial && result.partialOperable
    ? { listing: result.listing, keys: result.partialOperable } : null;
}

// Coordinates directory requests, cached visits, restoration and focus lifetime.
// Off: rereading a large SMB root holds the native folder lock for many seconds,
// and saved thumbnails cannot be shown until it ends. Pull to refresh instead.
const refreshRootAfterSelection: boolean = false;

export function useLibraryNavigation({
  db, router, params, focused, text, inFlightRef, setNotice, beginDisplayMeasurement,
  clearScrollPositions, queueScrollPosition, isScrollLocked, resetImports, startSelection, clearResults,
}: NavigationOptions) {
  const callbacks = useRef({ resetImports, startSelection, clearResults });
  useLayoutEffect(() => { callbacks.current = { resetImports, startSelection, clearResults }; });
  const [path, setPath] = useState<readonly string[]>([]);
  const focusPath = useRef<readonly string[]>([]);
  const forward = useRef<DirectoryHistory>([]);
  const lastMedia = useRef<LibraryMediaSession | null>(null);
  const [visits] = useState(createDirectoryVisitCache);
  const refreshedDirectories = useRef(new Set<string>());
  const coverRun = useRef<AbortController | null>(null);
  // What each folder last showed, kept even once outdated: going back shows it at once.
  const shownResults = useRef(new Map<string, Parameters<typeof visits.remember>[1]>());
  const rememberVisit = useCallback((path: readonly string[], result: Parameters<typeof visits.remember>[1]) => {
    if (result.listing.status !== 'complete' || result.recoveryPending) return;
    shownResults.current.set(JSON.stringify(path), result);
    const generation = directoryVisitEpoch();
    const root = result.listing.rootId;
    void readDirectorySnapshotIdentity(db, root, path).then((snapshot) => {
      if (snapshot && generation === directoryVisitEpoch()) visits.remember(path, result, generation, snapshot.identity);
    }).catch((error) => reportException('index', 'rememberVisit', error));
  }, [db, visits]);
  useEffect(() => subscribeCoverReplacements((root, replacements) => {
    visits.reconcile((path, result) => reconcileCoverVisit(result, root, path, replacements));
  }), [visits]);
  // The screen a folder was opened from: going back from that folder returns there.
  const returnRef = useRef<{ screen: '/favorites' | '/history'; path: readonly string[] } | null>(null);
  const [returnAt, setReturnAt] = useState<string | null>(null);
  const forgetReturn = useCallback(() => { returnRef.current = null; setReturnAt(null); }, []);
  const restorePending = useRef(true);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [listing, setListing] = useState<DirectoryListing>({ status: 'unselected' });
  const listingRef = useRef(listing);
  useLayoutEffect(() => { listingRef.current = listing; }, [listing]);
  const [loading, setLoading] = useState(true);
  const [optimization, setOptimization] = useState<OptimizationProgress | null>(null);
  const [optimizationCancellable, setOptimizationCancellable] = useState(false);
  const [cachedListing, setCachedListing] = useState(false);
  const [requests] = useState(createDirectoryRequestLifetime);
  const [selectionFailed, setSelectionFailed] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const [partialAccess, setPartialAccess] = useState<ReturnType<typeof partialAccessFor>>(null);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const recoveryPendingRef = useRef(recoveryPending);
  useLayoutEffect(() => { recoveryPendingRef.current = recoveryPending; }, [recoveryPending]);
  useFocusEffect(useCallback(() => () => {
    directoryBackgroundRefresh.cancel();
    requests.cancel();
    inFlightRef.current = false;
    setOptimization(null);
    forgetReturn();
  }, [forgetReturn, inFlightRef, requests]));
  // A folder entered before its contents arrived: the screen is already there, still empty.
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  const settleOpening = useCallback(() => { openingRef.current = false; setOpening(false); }, []);
  // Only where to reopen next time. Another write may be holding the database, so it is
  // queued and tried again, and losing it is not worth a message.
  const saving = useRef(Promise.resolve());
  const rememberOpened = useCallback((listing: Parameters<typeof rememberDirectory>[1], segments: readonly string[]) => {
    saving.current = saving.current.then(async () => {
      for (let attempt = 1; ; attempt++) {
        try { return await rememberDirectory(db, listing, segments); }
        catch (error) {
          if (attempt === 3) return reportException('index', 'saveDirectory', error);
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }
    });
    return saving.current;
  }, [db]);
  const verifyBehind = useCallback((requestId: string, segments: readonly string[],
    { root, key, held }: { root: string; key: string; held?: boolean }) => {
    void directoryBackgroundRefresh.run({
      root, activeRoot: activeRootId,
      current: () => requests.isCurrent(requestId) && !inFlightRef.current && focusPath.current === segments,
      read: (signal) => held ? readAndIndex(db, segments, root, { useCache: true, signal })
        : refreshCachedDirectory(db, segments, root, signal),
      publish: (result) => {
        if (result.listing.status !== 'complete' || result.listing.rootId !== root || result.listing.partial
            || !result.indexed || result.recoveryPending) {
          setIndexed(false);
          setPartialAccess(null);
          setCachedListing(true);
          setRecoveryPending(result.recoveryPending);
          return;
        }
        refreshedDirectories.current.add(key);
        rememberVisit(segments, result);
        // The same content keeps the same object: the list is not touched at all.
        setListing((current) => sameListing(current, result.listing) ? current : result.listing);
        setIndexed(true);
        setPartialAccess(null);
        setCachedListing(false);
        setRecoveryPending(false);
      },
      failed: (error) => {
        reportException('index', 'backgroundDirectoryRefresh', error);
        setIndexed(false);
        setPartialAccess(null);
        setCachedListing(true);
      },
      unavailable: () => {
        setIndexed(false);
        setPartialAccess(null);
        setCachedListing(true);
        setNotice(text.folderUnavailable);
      },
    });
  }, [db, rememberVisit, requests, inFlightRef, setNotice, text.folderUnavailable]);

  /** Choosing another managed folder waits for the file changes asked for before it. */
  const waitingForFiles = useRef(false);
  const load = useCallback(async (segments: readonly string[], selecting = false, force = false,
    initialListing?: Extract<DirectoryListing, { status: 'complete' }>) => {
    if (inFlightRef.current) return;
    directoryBackgroundRefresh.cancel();
    // Leaving the opened folder by another route than "back" ends the way back.
    const opened = returnRef.current;
    if (opened && (selecting || !opened.path.every((part, index) => segments[index] === part))) forgetReturn();
    if (selecting) refreshedDirectories.current.clear();
    if (!selecting) beginDisplayMeasurement('navigation', segments);
    // A folder shown before appears at once, waiting for nothing, so the next tap works
    // straight away. It is then checked behind the list.
    const onScreen = listingRef.current;
    const last = !selecting && !force && params.rootChanged !== '1' && !sameDirectory(segments, focusPath.current)
      ? shownResults.current.get(JSON.stringify(segments)) : undefined;
    if (last?.listing.status === 'complete' && onScreen.status === 'complete' && last.listing.rootId === onScreen.rootId) {
      const listing = last.listing;
      const request = requests.begin();
      requests.finish(request.id);
      // Keep what was left as it is now, including changes made while it was open.
      const leftKey = JSON.stringify(focusPath.current);
      const left = shownResults.current.get(leftKey);
      if (left) shownResults.current.set(leftKey, { ...left, listing: onScreen });
      restorePending.current = false;
      callbacks.current.resetImports();
      forward.current = recordDirectoryVisit(focusPath.current, segments, forward.current);
      queueScrollPosition(segments);
      focusPath.current = segments;
      setPath(segments);
      callbacks.current.clearResults();
      setListing(listing);
      setIndexed(last.indexed);
      setPartialAccess(partialAccessFor(last));
      setCachedListing(last.cached);
      setRecoveryPending(last.recoveryPending);
      setOptimization(null);
      setLoading(false);
      setSelectionFailed(false);
      setNotice('');
      // The check behind the list starts after the write, so the two never collide.
      void rememberOpened(listing, segments).then(() => verifyBehind(request.id, segments,
        { root: listing.rootId, key: JSON.stringify([listing.rootId, segments]), held: true }));
      return;
    }
    inFlightRef.current = true;
    const request = requests.begin();
    const endLoad = beginLibraryInterval('listState', { loading: true });
    let failed = false;
    let background: { root: string; key: string; held?: boolean } | undefined;
    const restoration = createDirectoryDisplayRestoration(() => queueScrollPosition(segments));
    setOptimizationCancellable(!selecting);
    const isCurrent = () => requests.isCurrent(request.id);
    const previousPath = focusPath.current;
    // Pulling down without an answer leaves what was there, with nothing that can be changed from it.
    const pulled = force && !selecting && onScreen.status === 'complete' && sameDirectory(segments, previousPath);
    const keepShown = () => {
      setIndexed(false);
      setPartialAccess(null);
      setCachedListing(true);
      setNotice(text.folderUnavailable);
    };
    let selectionWaiting = selecting;
    const subscription = selecting ? watchDirectoryProgress((event) => {
      if (!isCurrent()) return;
      if (event.stage === 'select' && selectionWaiting) { beginFolderSelectionMeasurement(); setOptimization({}); }
      if (event.stage === 'read' && event.request === request.id && event.total !== undefined && event.completed !== undefined) {
        setOptimization({ completed: event.completed, total: event.total });
      }
    }) : undefined;
    let selectionCommitted = false;
    // Entering a folder for the first time: move to it now and fill it while the screen slides in.
    const entering = !selecting && !force && onScreen.status === 'complete'
      && segments.length === previousPath.length + 1 && previousPath.every((part, index) => part === segments[index]);
    if (entering) {
      const leftKey = JSON.stringify(previousPath);
      const left = shownResults.current.get(leftKey);
      if (left) shownResults.current.set(leftKey, { ...left, listing: onScreen });
      openingRef.current = true;
      setOpening(true);
      focusPath.current = segments;
      setPath(segments);
      callbacks.current.clearResults();
      setListing({ status: 'complete', rootId: onScreen.rootId, label: onScreen.label,
        directoryLabel: segments[segments.length - 1], entries: [] });
      setIndexed(false);
      setPartialAccess(null);
      setCachedListing(false);
      setRecoveryPending(false);
    }
    try {
      let previousRoot: string | null = null;
      let selectedRoot: string | null = null;
      if (selecting) {
        await waitForFileQueue((waiting) => {
          waitingForFiles.current = waiting;
          if (!isCurrent()) return;
          setOptimizationCancellable(waiting);
          setOptimization(waiting ? {} : null);
        });
        if (!isCurrent()) return;
        const choice = await pickFolder({ activeRoot: activeRootId, select: selectRoot }, () => {
          selectionCommitted = true;
          selectionWaiting = false;
          visits.clear();
        });
        if (!choice) { cancelFolderSelectionMeasurement(); return; }
        ({ previous: previousRoot, root: selectedRoot } = choice);
        if (!selectedRoot) throw new Error('Selected folder is unavailable');
        if (!isCurrent()) return;
        setOptimizationCancellable(true);
      }
      if (!isCurrent()) return;
      restorePending.current = false;
      callbacks.current.resetImports();
      if (force) visits.clear();
      if (force || selecting) shownResults.current.clear();
      const visited = visits.get(segments, directoryVisitEpoch());
      const currentListing = listingRef.current;
      let cachedVisit = !selecting && !force && visited?.generation === directoryVisitEpoch()
        && visited.result.listing.status === 'complete' && currentListing.status === 'complete'
        && visited.result.listing.rootId === currentListing.rootId ? visited.result : undefined;
      if (cachedVisit?.listing.status === 'complete') {
        const root = cachedVisit.listing.rootId;
        const snapshot = await readDirectorySnapshotIdentity(db, root, segments);
        if (!visited || !matchesDirectoryVisit(visited, snapshot) || await activeRootId() !== root
            || visited?.generation !== directoryVisitEpoch()) {
          visits.clear();
          cachedVisit = undefined;
        }
      }
      if (!isCurrent()) return;
      if (!cachedVisit && !entering) setLoading(true);
      setSelectionFailed(false);
      setNotice('');
      if (selecting) callbacks.current.startSelection();
      const selection = selecting && selectedRoot ? await openFolder(previousRoot, selectedRoot, {
        reuse: (next) => reuseSelectedDirectory(db, next, request.signal),
        organize: (next) => optimizeSelectedDirectory(db, next, { signal: request.signal, progressId: request.id, check: true }),
        advertise: () => adTrigger('organize'),
      }) : undefined;
      if (selection && !selection.complete && isCurrent()
          && !(selection.root.listing.status === 'complete' && selection.root.listing.partial)) setNotice(text.folderPartial);
      const next = selection?.root ?? cachedVisit ?? await readAndIndex(db, segments, undefined, {
        useCache: !force, changesOnly: force && !selecting && !initialListing,
        progressId: selecting ? request.id : undefined, signal: request.signal, initialListing,
        onListing: (initial) => {
          // A refresh keeps the list that is there until the whole answer has arrived.
          if (!isCurrent() || (force && sameDirectory(segments, previousPath))) return;
          if (!selecting) restoration.queueOnce();
          focusPath.current = segments;
          setPath(segments);
          setListing(initial);
          settleOpening();
          setIndexed(false);
          setPartialAccess(null);
          setCachedListing(false);
          if (!selecting) {
            setOptimization(null);
            setLoading(false);
          }
        },
      });
      if (selecting && next.listing.status !== 'complete') cancelFolderSelectionMeasurement();
      if (!isCurrent()) return;
      if (pulled && (next.listing.status === 'unavailable' || next.listing.status === 'incomplete')) { keepShown(); return; }
      if (next.listing.status === 'complete') {
        const key = JSON.stringify([next.listing.rootId, segments]);
        if (next.indexed && !next.listing.partial && !next.recoveryPending) {
          // Saved contents of a folder returned to are checked behind the list.
          if ((refreshRootAfterSelection || selection?.returned || params.savedFolder === '1') && shouldRefreshSelectedRoot(next.cached, segments, selecting, params.rootChanged)
              && !refreshedDirectories.current.has(key)) background = { root: next.listing.rootId, key };
        }
        rememberVisit(segments, next);
        forward.current = selecting ? [] : recordDirectoryVisit(previousPath, segments, forward.current);
        if (selecting) {
          lastMedia.current = null;
          clearScrollPositions();
        }
        restoration.queueOnce();
      }
      focusPath.current = segments;
      setPath(segments);
      callbacks.current.clearResults();
      setListing(next.listing);
      setIndexed(next.indexed);
      setPartialAccess(partialAccessFor(next));
      setCachedListing(next.cached);
      setRecoveryPending(next.recoveryPending);
      // A pull refresh reads only this folder; the ones that just appeared get their covers behind it.
      if (force && !selecting && next.listing.status === 'complete' && next.indexed && !folderScan.running()) {
        const { rootId, entries } = next.listing;
        coverRun.current?.abort();
        const { signal } = coverRun.current = new AbortController();
        const failed = (error: unknown) => reportException('index', 'coverNewFolders', error);
        void coverNewFolders({
          rootId, path: segments, entries, signal, failed, ready: retryDirectoryPreviews,
          saved: async (path) => (await readDirectorySnapshot(db, rootId, path))?.listing ?? null,
          known: async (path) => !!await readDirectorySnapshotIdentity(db, rootId, path),
          read: async (path) => (await refreshCachedDirectory(db, path, rootId, signal)).listing,
        }).catch(failed);
      }
      await rememberOpened(next.listing, segments);
    } catch (error) { failed = true; if (selecting) cancelFolderSelectionMeasurement(); reportException('index', 'refresh', error);
      if (!isCurrent()) return;
      if (selecting && !selectionCommitted) setSelectionFailed(true);
      else if (pulled) keepShown();
      else {
        focusPath.current = segments;
        setPath(segments);
        setIndexed(false);
        setListing({ status: 'incomplete' });
      }
    } finally {
      endLoad(!failed && isCurrent() && !request.signal.aborted && (!selecting || selectionCommitted));
      subscription?.remove();
      if (requests.finish(request.id)) {
        settleOpening();
        setOptimization(null);
        inFlightRef.current = false;
        setLoading(false);
        if (background) {
          const { root, key, held } = background;
          verifyBehind(request.id, segments, { root, key, held });
        }
      }
    }
  }, [beginDisplayMeasurement, db, rememberVisit, text.folderPartial, text.folderUnavailable, params.rootChanged, params.savedFolder, clearScrollPositions, queueScrollPosition, inFlightRef, setNotice, requests, visits, forgetReturn, verifyBehind, rememberOpened, settleOpening]);

  const cancelOptimization = useCallback(() => {
    cancelFolderSelectionMeasurement();
    requests.cancel();
    inFlightRef.current = false;
    setOptimization(null);
    setLoading(false);
    // Nothing has been chosen yet, so the folder on screen is still the one that is managed.
    if (waitingForFiles.current) return;
    setIndexed(false);
    setCachedListing(false);
    setListing({ status: 'incomplete' });
    setNotice(text.folderUnavailable);
  }, [inFlightRef, requests, setNotice, text.folderUnavailable]);

  useEffect(() => {
    if (!focused || params.rootChanged === '1' || inFlightRef.current || loading || optimization || listing.status !== 'complete') return;
    const frame = requestAnimationFrame(() => finishFolderSelectionMeasurement(listing.entries.length, cachedListing));
    return () => cancelAnimationFrame(frame);
  }, [focused, params.rootChanged, loading, optimization, listing, cachedListing, inFlightRef]);

  const rememberMedia = useCallback((session: LibraryMediaSession) => { lastMedia.current = session; }, []);

  const openLastMedia = useCallback(() => {
    const session = lastMedia.current;
    if (!session || inFlightRef.current) return;
    directoryBackgroundRefresh.cancel();
    inFlightRef.current = true;
    setNotice('');
    let failure: OpenFailure | undefined;
    void (async () => {
      const { rootId, path: mediaPath, identity } = session.source;
      if (!identity || await activeRootId() !== rootId) return false;
      const file = await observeFile(rootId, mediaPath);
      if (file.state !== 'present' || !sameEntryIdentity(file.fingerprint ?? null, identity)) return false;
      return openLibraryMedia(db, { ...session.source, onFailure: (why) => { failure = why; }, onViewed: (current) => {
        lastMedia.current = { ...session, source: { ...session.source, ...current } };
      } }, session.entries);
    })().then((opened) => {
      if (opened) beginDisplayMeasurement('mediaReturn', focusPath.current);
      if (!opened) { lastMedia.current = null; setNotice(failureText(text, failure)); }
    }).catch((error) => {
      reportException('index', 'reopenMedia', error);
      setNotice(text.mediaUnavailable);
    }).finally(() => { inFlightRef.current = false; });
  }, [beginDisplayMeasurement, db, inFlightRef, setNotice, text]);

  /** True when "back" belonged to the screen this folder was opened from. */
  const returnToOrigin = useCallback(() => {
    const opened = returnRef.current;
    if (!opened || !sameDirectory(opened.path, focusPath.current)) return false;
    forgetReturn();
    router.navigate(opened.screen);
    return true;
  }, [forgetReturn, router]);
  const goBack = useCallback(() => {
    if (openingRef.current) {
      requests.cancel();
      inFlightRef.current = false;
      settleOpening();
    }
    if (!returnToOrigin()) void load(focusPath.current.slice(0, -1));
  }, [load, returnToOrigin, requests, inFlightRef, settleOpening]);

  const handleDirectorySwipe = useCallback((direction: 'left' | 'right') => {
    if (inFlightRef.current || isScrollLocked()) return;
    if (direction === 'right' && returnToOrigin()) return;
    const target = directorySwipeTarget(focusPath.current, direction, forward.current, !!lastMedia.current);
    if (target?.type === 'directory' && !sameDirectory(target.path, focusPath.current)) void load(target.path);
    else if (target?.type === 'lastMedia') openLastMedia();
  }, [inFlightRef, isScrollLocked, load, openLastMedia, returnToOrigin]);
  useEffect(() => {
    if (typeof params.openFolder !== 'string') return;
    // '/' is the managed folder itself: an empty value may not survive as a parameter.
    const segments = params.openFolder === '/' ? [] : params.openFolder.split('/');
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      router.setParams({ openFolder: undefined, returnTo: undefined, highlight: undefined });
      if (segments.every((part) => part && part !== '.' && part !== '..' && !part.includes('\0'))) {
        forgetReturn();
        if (params.returnTo === 'favorites' || params.returnTo === 'history') {
          returnRef.current = { screen: `/${params.returnTo}`, path: segments };
          setReturnAt(JSON.stringify(segments));
        }
        void load(segments);
      } else setNotice(text.folderUnavailable);
    });
    return () => { active = false; };
  }, [params.openFolder, params.returnTo, forgetReturn, load, router, setNotice, text.folderUnavailable]);

  useFocusEffect(useCallback(() => {
    if (inFlightRef.current || params.rootChanged === '1' || typeof params.openFolder === 'string') return;
    let active = true;
    const controller = new AbortController();
    const opened = focusPath.current;
    const restoring = restorePending.current;
    const current = () => active && !inFlightRef.current && focusPath.current === opened
      && restorePending.current === restoring;
    const refresh = async () => {
      const visible = listingRef.current;
      const changed = takeLibraryChanged();
      if (changed) {
        visits.clear();
        shownResults.current.clear();
      }
      if (!restoring && !changed && !openingRef.current && visible.status === 'complete' && !recoveryPendingRef.current
          && await activeRootId() === visible.rootId) return;
      if (restoring) {
        setLoading(true);
        if (restoreAttempt > 0) setSelectionFailed(false);
      }
      const { path: target, next } = restoring
        ? await restoreDirectory(db, await activeRootId(), (segments, root) => readAndIndex(db, segments, root, { useCache: true, signal: controller.signal }))
        : { path: opened, next: await readAndIndex(db, opened, undefined, { useCache: true, indexOnly: !changed, signal: controller.signal }) };
      if (!current()) return;
      rememberVisit(target, next);
      if (restoring) {
        restorePending.current = next.listing.status !== 'complete';
        focusPath.current = target;
        setPath(target);
        setLoading(false);
        if (next.listing.status === 'complete') {
          void resumeFolderScan(db, next.listing.rootId).catch((error) => reportException('index', 'resumeFolderScan', error));
        }
      }
      settleOpening();
      setListing(next.listing);
      setIndexed(next.indexed);
      setPartialAccess(partialAccessFor(next));
      setCachedListing(next.cached);
      setRecoveryPending(next.recoveryPending);
    };
    void refresh().catch((error) => {
      if (!controller.signal.aborted) reportException('index', restoring ? 'restoreDirectory' : 'focusRefresh', error);
      if (!current()) return;
      setIndexed(false);
      setListing({ status: 'incomplete' });
      setLoading(false);
    });
    return () => { active = false; controller.abort(); };
  }, [db, params.rootChanged, params.openFolder, rememberVisit, restoreAttempt, inFlightRef, settleOpening, visits]));

  /** What these folders showed is out of date, and so is everything below the addresses that are gone.
   * Names the folder on screen when it, or a folder in it, is one of them. */
  const changedFolders = useCallback((folders: readonly (readonly string[])[], gone: readonly string[] = []) => {
    for (const key of [...shownResults.current.keys()]) {
      const shown = (JSON.parse(key) as string[]).join('/');
      if (folders.some((folder) => folder.join('/') === shown)
          || gone.some((address) => shown === address || shown.startsWith(address + '/'))) shownResults.current.delete(key);
    }
    const here = focusPath.current;
    return folders.some((folder) => here.every((part, index) => folder[index] === part)) ? here : null;
  }, []);
  const isShown = useCallback((path: readonly string[]) => focusPath.current === path, []);
  // Something restored from the trash can arrive after the library is back on screen.
  useEffect(() => {
    if (!focused) return;
    return onLibraryChanged(() => {
      if (inFlightRef.current || listingRef.current.status !== 'complete') return;
      takeLibraryChanged();
      visits.clear();
      shownResults.current.clear();
      const here = focusPath.current;
      void readAndIndex(db, here, undefined, { useCache: true }).then((next) => {
        if (focusPath.current !== here || inFlightRef.current) return;
        rememberVisit(here, next);
        setListing(next.listing);
        setIndexed(next.indexed);
        setPartialAccess(partialAccessFor(next));
        setCachedListing(next.cached);
        setRecoveryPending(next.recoveryPending);
      }).catch((error) => reportException('index', 'refreshAfterChange', error));
    });
  }, [db, focused, inFlightRef, rememberVisit, visits]);

  const resetNavigationHistory = useCallback(() => {
    directoryBackgroundRefresh.cancel();
    refreshedDirectories.current.clear();
    visits.clear();
    forward.current = [];
    lastMedia.current = null;
    clearScrollPositions();
  }, [clearScrollPositions, visits]);

  const retryDirectory = useCallback(() => {
    if (restorePending.current) setRestoreAttempt((n) => n + 1);
    else void load(path, false, true);
  }, [load, path]);

  return {
    path, listing, loading, indexed, partialAccess, recoveryPending, cachedListing,
    optimization, optimizationCancellable, selectionFailed, load, cancelOptimization, retryDirectory, resetNavigationHistory,
    setListing, setIndexed, setPartialAccess, setRecoveryPending, setLoading, rememberMedia, handleDirectorySwipe,
    goBack, changedFolders, isShown, rememberVisit, opening, canReturn: returnAt !== null, returnsElsewhere: returnAt === JSON.stringify(path),
  };
}
