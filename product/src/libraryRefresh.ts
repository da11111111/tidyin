import type { SQLiteDatabase } from 'expo-sqlite';

import { readPublicDirectory } from './archiveDisposal';
import { measurePerformance, reportException } from './diagnostics';
import { invalidateDirectorySnapshots, readDirectorySnapshot, readFreshDirectory } from './directorySnapshot';
import { reconcileImports } from './importFiles';
import { addIndexedDates, checkInterruptedMoves, indexListing } from './libraryIndex';
import { reconcileTrashRestores } from './trash';
import { activeRootId, validateDirectory, type DirectoryListing } from './rootFiles';

type RefreshOptions = {
  useCache?: boolean; progressId?: string; signal?: AbortSignal;
  initialListing?: Extract<DirectoryListing, { status: 'complete' }>;
  onListing?: (listing: Extract<Awaited<ReturnType<typeof readPublicDirectory>>, { status: 'complete' }>) => void;
};

// Serialize refreshes for this database, including calls from different screens.
// A cancelled request may still be awaiting a provider, but cannot commit its scan.
const refreshes = new WeakMap<SQLiteDatabase, Promise<void>>();
export function readAndIndex(
  db: SQLiteDatabase, path: readonly string[], expectedRoot?: string, options: RefreshOptions = {},
) {
  const previous = refreshes.get(db) ?? Promise.resolve();
  const result = measurePerformance('refreshTotal', () => previous.then(() => performReadAndIndex(db, path, expectedRoot, options)));
  const settled = result.then(() => {}, () => {});
  refreshes.set(db, settled);
  void settled.then(() => { if (refreshes.get(db) === settled) refreshes.delete(db); });
  return result;
}

function requireActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Directory refresh cancelled');
}

async function performReadAndIndex(
  db: SQLiteDatabase, path: readonly string[], expectedRoot: string | undefined, options: RefreshOptions,
) {
  const { signal } = options;
  requireActive(signal);
  let cached = false;
  let saved = null;
  const root = await activeRootId();
  const fresh = () => readFreshDirectory(db, expectedRoot ?? root, path,
    () => readPublicDirectory(db, path, options.progressId));
  if (options.useCache) {
    if (root && (!expectedRoot || root === expectedRoot)) {
      saved = await measurePerformance('cacheLookup', () => readDirectorySnapshot(db, root, path));
      if (saved && !await validateDirectory(root, path, saved.identity)) {
        await invalidateDirectorySnapshots(db, root, path);
        saved = null;
      }
      cached = !!saved;
    }
  }
  const initial = !path.length && options.initialListing?.partial && options.initialListing.rootId === root
    ? options.initialListing : undefined;
  let listing = saved?.listing ?? initial ?? await fresh();
  requireActive(signal);
  if (listing.status === 'complete' && await activeRootId() !== listing.rootId) {
    return { listing: { status: 'needs_access' as const }, indexed: false, recoveryPending: false, cached: false };
  }
  requireActive(signal);
  if (expectedRoot && listing.status === 'complete' && listing.rootId !== expectedRoot) {
    return { listing: { status: 'needs_access' as const }, indexed: false, recoveryPending: false, cached: false };
  }
  // A partial provider response cannot establish that missing indexed items were deleted.
  if (listing.status === 'complete') options.onListing?.(listing);
  if (listing.status === 'complete' && listing.partial) {
    return { listing, indexed: false, recoveryPending: false, cached: false };
  }
  const recoveryPending = await measurePerformance('dbRecovery', async () => {
  let importRecoveryPending = false;
  if (listing.status === 'complete') {
    try { await reconcileImports(db, listing.rootId); }
    catch (error) { reportException('index', 'reconcileImports', error); importRecoveryPending = true; }
  }
  requireActive(signal);
  return listing.status === 'complete'
    && (importRecoveryPending
      || !await checkInterruptedMoves(db, listing.rootId).catch((error) => { reportException('index', 'checkInterruptedMoves', error); return false; })
      || !await reconcileTrashRestores(db, listing.rootId).catch((error) => { reportException('index', 'reconcileTrashRestores', error); return false; }));
  });
  requireActive(signal);
  // Recovery can invalidate snapshots. Re-read the marker after recovery before
  // presenting cached rows as operable.
  if (cached && listing.status === 'complete') {
    const refreshed = await readDirectorySnapshot(db, listing.rootId, path);
    if (refreshed && refreshed.identity === saved?.identity) listing = refreshed.listing;
    else {
      cached = false;
      listing = await fresh();
    }
  }
  requireActive(signal);
  if (listing.status === 'complete' && await activeRootId() !== listing.rootId) {
    return { listing: { status: 'needs_access' as const }, indexed: false, recoveryPending: false, cached: false };
  }
  requireActive(signal);
  const currentListing = listing;
  const indexed = currentListing.status === 'complete' && !recoveryPending
    && (cached || await measurePerformance('dbIndex', () => indexListing(db, currentListing, path, signal), currentListing.entries.length).catch((error) => {
      requireActive(signal); reportException('index', 'indexListing', error); return false;
    }));
  requireActive(signal);
  if (!cached && indexed && listing.status === 'complete') listing = await addIndexedDates(db, listing, path).catch((error) => { reportException('index', 'addIndexedDates', error); return listing; });
  return { listing, indexed, recoveryPending, cached };
}
