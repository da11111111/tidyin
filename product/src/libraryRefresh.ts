import type { SQLiteDatabase } from 'expo-sqlite';

import { publicListing, readPublicDirectory } from './archiveDisposal';
import { readChangedListing } from './changedListing';
import { measurePerformance, reportException } from './diagnostics';
import { readDirectorySnapshot, readFreshDirectory, withFolderSizes } from './directorySnapshot';
import { sameEntryIdentity } from './fileIdentity';
import { changeRunning, fileChanges, takeTurn } from './fileTurns';
import { reconcileImports } from './importFiles';
import { clearPartialDirectories, readPartialDirectory, rememberPartialDirectory } from './partialDirectoryCache';
import { readPartialDirectoryAccess } from './partialDirectoryAccess';
import { hasPendingRecovery } from './pendingRecovery';
import { addIndexedDates, checkInterruptedMoves, indexListing } from './libraryIndex';
import { restoreDetachedMarks } from './detachedMarks';
import { adoptNetworkIdentitiesOnce } from './networkIdentities';
import { reconcileTrashRestores } from './trash';
import { activeRootId, isNetworkRoot, observeFile, readDirectoryChanges, type DirectoryListing } from './rootFiles';

type RefreshOptions = {
  useCache?: boolean; progressId?: string; signal?: AbortSignal;
  indexOnly?: boolean;
  /** Ask the provider only about what is new since the saved listing. */
  changesOnly?: boolean;
  initialListing?: Extract<DirectoryListing, { status: 'complete' }>;
  /** `unsized` is the list the sizes were added to. */
  onListing?: (listing: Extract<Awaited<ReturnType<typeof readPublicDirectory>>, { status: 'complete' }>,
    unsized?: DirectoryListing) => void;
  scannedListing?: DirectoryListing;
  /** `fileChanges` when that read began: a change made since makes it be read again. */
  scannedAt?: number;
  background?: boolean;
  planned?: boolean;
  expectedDirectoryIdentity?: string;
  expectedIndexRevision?: string;
};

// Serialize refreshes for this database, including calls from different screens.
// A cancelled request may still be awaiting a provider, but cannot commit its scan.
export function readAndIndex(
  db: SQLiteDatabase, path: readonly string[], expectedRoot?: string, options: RefreshOptions = {},
) {
  return measurePerformance('refreshTotal', async () => await savedDuringChange(db, path, expectedRoot, options) ?? takeTurn(db, async () => {
    // Adding up folder sizes walks every file below, so the sizes of the first frame are reused.
    let first: { listing: DirectoryListing; sizedListing: Extract<DirectoryListing, { status: 'complete' }> } | undefined;
    const onListing = options.onListing;
    const read = await performReadAndIndex(db, path, expectedRoot, onListing ? { ...options,
      onListing: (sizedListing, listing) => {
        // A partial list shown from memory comes without sizes, so it is not reused.
        if (listing) first = { listing, sizedListing };
        onListing(sizedListing);
      },
    } : options);
    // A saved list means nothing was written since, so the sizes cannot have changed.
    if (first && read.cached && read.listing === first.listing) return { ...read, listing: first.sizedListing };
    // After indexing, so a first visit carries the sizes it has just recorded.
    return read.listing.status === 'complete' ? { ...read, listing: await sized(db, read.listing, path) } : read;
  }));
}

/** Opening a folder does not wait for a file that is being moved: its saved list is shown as it is. The
 * record of that move looks like one left behind by a stopped app, so it must not be asked about here. */
async function savedDuringChange(db: SQLiteDatabase, path: readonly string[], expectedRoot: string | undefined, options: RefreshOptions) {
  if (!options.useCache || options.background || options.expectedDirectoryIdentity || !changeRunning(db)) return null;
  const root = await activeRootId();
  if (!root || (expectedRoot && expectedRoot !== root)) return null;
  const saved = await readDirectorySnapshot(db, root, path);
  if (!saved) return null;
  const listing = await sized(db, saved.listing, path);
  requireActive(options.signal);
  options.onListing?.(listing);
  return { listing, indexed: true, recoveryPending: false, cached: true };
}

async function sized<T extends Extract<DirectoryListing, { status: 'complete' }>>(
  db: SQLiteDatabase, listing: T, path: readonly string[],
) {
  return withFolderSizes(db, listing, path).catch((error) => { reportException('index', 'folderSizes', error); return listing; });
}

function requireActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Directory refresh cancelled');
}

/** Keep an uninterruptible provider read outside the foreground index queue. */
export async function refreshCachedDirectory(db: SQLiteDatabase, path: readonly string[], root: string, signal: AbortSignal) {
  requireActive(signal);
  const scannedAt = fileChanges(db);
  const listing = await readPublicDirectory(db, path);
  requireActive(signal);
  if ((listing.status === 'complete' && listing.rootId !== root) || await activeRootId() !== root) {
    return { listing: { status: 'incomplete' as const }, indexed: false, recoveryPending: false, cached: false };
  }
  return readAndIndex(db, path, root, { signal, scannedListing: listing, scannedAt, background: true });
}

async function performReadAndIndex(
  db: SQLiteDatabase, path: readonly string[], expectedRoot: string | undefined, options: RefreshOptions,
) {
  const { signal } = options;
  requireActive(signal);
  const preparePartial = async (listing: Extract<DirectoryListing, { status: 'complete' }>, cached: boolean) => {
    let recoveryPending = true;
    let partialOperable: ReadonlySet<string> = new Set();
    try {
      // What was given up on holds back only its own files, so it does not stop this list.
      recoveryPending = await hasPendingRecovery(db, listing.rootId, { background: true });
      if (!recoveryPending) {
        partialOperable = await readPartialDirectoryAccess(db, listing.rootId, path, listing.entries, async (id, target) => {
          const observed = await observeFile(id, target);
          return observed.state === 'present' ? observed.fingerprint : null;
        });
      }
    } catch (error) {
      requireActive(signal);
      reportException('index', 'readPartialDirectoryAccess', error);
      recoveryPending = true;
    }
    requireActive(signal);
    if (await activeRootId() !== listing.rootId) return { listing: { status: 'needs_access' as const }, indexed: false, recoveryPending: false, cached: false };
    return { listing, indexed: false, recoveryPending, cached, partialOperable };
  };
  let cached = false;
  let saved = null;
  const root = await activeRootId();
  if (root) await adoptNetworkIdentitiesOnce(db, root, isNetworkRoot, observeFile)
    .catch((error) => { reportException('index', 'adoptNetworkIdentities', error); });
  // Organizing in the background runs this again after each folder it saves, below.
  if (root && !options.background) await restoreDetachedMarks(db, root)
    .catch((error) => { reportException('index', 'restoreDetachedMarks', error); });
  requireActive(signal);
  if (options.background && (!root || root !== expectedRoot || await hasPendingRecovery(db, root, { background: true }))) {
    return { listing: { status: 'incomplete' as const }, indexed: false, recoveryPending: true, cached: false };
  }
  const readAll = () => readPublicDirectory(db, path, options.progressId);
  const read = () => {
    if (options.scannedListing) return options.scannedAt === undefined || options.scannedAt === fileChanges(db)
      ? Promise.resolve(options.scannedListing) : readAll();
    if (!options.changesOnly || !root) return readAll();
    return readChangedListing({
      snapshot: async () => (await readDirectorySnapshot(db, root, path))?.listing ?? null,
      readChanges: (known) => readDirectoryChanges(path, known),
      readAll, visible: (listing) => publicListing(db, listing, path),
    });
  };
  const fresh = () => readFreshDirectory(db, expectedRoot ?? root, path, read, signal, options.planned);
  if (options.useCache) {
    if (root && (!expectedRoot || root === expectedRoot)) {
      saved = await measurePerformance('cacheLookup', () => readDirectorySnapshot(db, root, path));
      if (options.expectedDirectoryIdentity && saved && !sameEntryIdentity(saved.identity, options.expectedDirectoryIdentity)) {
        return { listing: { status: 'incomplete' as const }, indexed: false, recoveryPending: false, cached: false };
      }
      cached = !!saved;
      if (!saved) {
        const partial = readPartialDirectory(root, path);
        if (partial) {
          requireActive(signal);
          if (await activeRootId() !== root) return { listing: { status: 'needs_access' as const }, indexed: false, recoveryPending: false, cached: false };
          options.onListing?.(partial);
          return await preparePartial(partial, true);
        }
      }
    }
  } else if (root) clearPartialDirectories(root);
  const initial = !path.length && options.initialListing?.partial && options.initialListing.rootId === root
    ? options.initialListing : undefined;
  if (options.indexOnly && !saved && !initial) {
    const status = !root || (expectedRoot && root !== expectedRoot) ? 'needs_access' as const : 'incomplete' as const;
    return { listing: { status }, indexed: false, recoveryPending: false, cached: false };
  }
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
  // The first frame already needs the sizes, or a size order would jump once they arrive.
  if (listing.status === 'complete' && options.onListing) options.onListing(await sized(db, listing, path), listing);
  requireActive(signal);
  if (listing.status === 'complete' && listing.partial) {
    if (options.background) return { listing: { status: 'incomplete' as const }, indexed: false, recoveryPending: false, cached: false };
    rememberPartialDirectory(listing.rootId, path, listing);
    return await preparePartial(listing, false);
  }
  // Cached rows are for display. Actual file operations still verify scope,
  // identity and boundaries immediately before touching the source.
  if (cached && listing.status === 'complete' && !await hasPendingRecovery(db, listing.rootId)) {
    requireActive(signal);
    if (await activeRootId() !== listing.rootId) return { listing: { status: 'needs_access' as const }, indexed: false, recoveryPending: false, cached: false };
    return { listing, indexed: true, recoveryPending: false, cached: true };
  }
  const recoveryPending = options.background ? false : await measurePerformance('dbRecovery', async () => {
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
    if (refreshed && sameEntryIdentity(refreshed.identity, saved?.identity ?? null)) listing = refreshed.listing;
    else {
      if (options.indexOnly) return { listing: { status: 'incomplete' as const }, indexed: false, recoveryPending: false, cached: false };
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
    && (cached || await measurePerformance('dbIndex', () => indexListing(db, currentListing, path, signal,
      options.expectedDirectoryIdentity, options.planned, options.expectedIndexRevision), currentListing.entries.length).catch((error) => {
      requireActive(signal); reportException('index', 'indexListing', error); return false;
    }));
  requireActive(signal);
  // A read may have indexed an entry under a new row; keep its favorites and history.
  if (!cached && indexed && listing.status === 'complete') await restoreDetachedMarks(db, listing.rootId)
    .catch((error) => { reportException('index', 'restoreDetachedMarks', error); });
  // A listing that could not be saved still shows the dates already known, or it would sort by name.
  if (!cached && listing.status === 'complete') listing = await addIndexedDates(db, listing, path).catch((error) => { reportException('index', 'addIndexedDates', error); return listing; });
  return { listing, indexed, recoveryPending, cached };
}
