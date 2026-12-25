import type { SQLiteDatabase } from 'expo-sqlite';

import { measurePerformance, reportDiagnostic, reportException } from './diagnostics';
import { createBackgroundScan } from './backgroundScan';
import { publicListing, readPublicDirectory } from './archiveDisposal';
import { readChangedListing } from './changedListing';
import { readAndIndex, refreshCachedDirectory } from './libraryRefresh';
import { optimizeSelection } from './optimizeDirectories';
import { hasCompleteDirectorySnapshots, readDirectorySnapshot } from './directorySnapshot';
import { activeRootId, getThumbnail, observeFile, readDirectoryChanges, validateDirectory } from './rootFiles';
import type { DirectoryListing } from './rootFiles';
import { prepareFolderCover } from './albumCover';
import { findReusableDirectory } from './selectedDirectoryReuse';
import { createSelectedDirectoryDiscovery } from './selectedDirectoryDiscovery';
import { captureDirectoryIndexRevision } from './directoryIndexRevision';
import { createSelectedFolderIdentityVerifier } from './selectedDirectoryIdentity';
import { traceLibraryEvent } from './libraryInteractionTrace';

async function traceOptimizationStep<T>(stage: number, operation: () => Promise<T>): Promise<T> {
  const started = performance.now();
  let succeeded = false;
  try { const result = await operation(); succeeded = true; return result; }
  finally { traceLibraryEvent('optimizationStep', { value: stage, duration: performance.now() - started, ready: succeeded }); }
}

export const folderScan = createBackgroundScan((error) => reportException('folderOptimization', 'backgroundScan', error));

/** Continue an unfinished traversal, for example after the app restarts. */
export async function resumeFolderScan(db: SQLiteDatabase, rootId: string) {
  if (folderScan.running() || await hasCompleteDirectorySnapshots(db, rootId)) return;
  if (folderScan.running() || await activeRootId() !== rootId) return;
  await optimizeSelectedDirectory(db, rootId, {});
}

/** Reuse a folder organized before, while it is the selected one and can still be read.
 * What changed since then is looked for behind it. */
export async function reuseSelectedDirectory(db: SQLiteDatabase, root: string, signal: AbortSignal) {
  const saved = await findReusableDirectory(root, signal, {
    activeRoot: activeRootId,
    validateRoot: () => validateDirectory(root, [], null),
    readRoot: () => readAndIndex(db, [], root, { useCache: true, indexOnly: true, signal }),
    completeSnapshots: () => hasCompleteDirectorySnapshots(db, root),
  });
  if (!saved) return null;
  try {
    const checked = (await optimizeSelectedDirectory(db, root, { signal, check: true })).root;
    if (checked.listing.status === 'complete' && checked.indexed) return checked;
  } catch (error) {
    if (signal.aborted) throw error;
    reportException('folderOptimization', 'checkSaved', error);
  }
  return saved;
}

/** Compares names only, so a folder of any size costs one listing of its names. */
async function sameNames(db: SQLiteDatabase, path: readonly string[], saved: Extract<DirectoryListing, { status: 'complete' }>) {
  const now = await readDirectoryChanges(path, saved.entries.map(({ name }) => name));
  // An installed app from before this could be asked: what was saved is used, as it always was.
  if (!now) return true;
  if (now.status !== 'complete' || now.partial || now.rootId !== saved.rootId || !now.kept) {
    // The top folder was just confirmed to open, so its saved list may still be shown.
    if (!path.length) return true;
    throw new Error('Folder names unavailable');
  }
  return now.kept.length === saved.entries.length && !(await publicListing(db, now, path)).entries.length;
}

/** A missing cover never makes the folder traversal fail. */
async function prepareCover(db: SQLiteDatabase, rootId: string, path: readonly string[]) {
  try {
    // Use the saved listing, so the screen later asks for the very same thumbnail.
    const saved = await readDirectorySnapshot(db, rootId, path);
    if (saved?.listing.status === 'complete') await prepareFolderCover(rootId, path, saved.listing.entries, getThumbnail);
  } catch (error) {
    reportException('folderOptimization', 'prepareCover', error);
  }
}

/** Index the selected root and every reachable descendant through one workflow. */
/** Resolves when the top level is usable; descendants continue in folderScan. */
export function optimizeSelectedDirectory(db: SQLiteDatabase, rootId: string, options: {
  signal?: AbortSignal;
  progressId?: string;
  /** The person chose this folder: look for what changed in saved folders and for missing covers. */
  check?: boolean;
}) {
  return folderScan.start((signal, ready: (root: Awaited<ReturnType<typeof readAndIndex>>) => void, progress) => measurePerformance('descendantOptimization', async () => {
    const active = async () => !signal.aborted && await traceOptimizationStep(1, activeRootId) === rootId;
    const validateIdentity = createSelectedFolderIdentityVerifier({
      validate: (path, identity) => traceOptimizationStep(2, () => validateDirectory(rootId, path, identity)),
      observe: (path) => traceOptimizationStep(3, () => observeFile(rootId, path.join('/'))),
      report: (reason) => reportDiagnostic('folderOptimization', reason, reason.endsWith('Error') ? 'error' : 'unspecified'),
    });
    const discovery = createSelectedDirectoryDiscovery({
      active, signal,
      validateIdentity,
      snapshot: (path) => traceOptimizationStep(4, () => readDirectorySnapshot(db, rootId, path)),
      revision: (path, identity) => traceOptimizationStep(5, () => captureDirectoryIndexRevision(db, rootId, path, identity)),
      read: (path) => traceOptimizationStep(6, () => {
        const readAll = () => readPublicDirectory(db, path, path.length ? undefined : options.progressId);
        return !options.check ? readAll() : readChangedListing({
          snapshot: async () => (await readDirectorySnapshot(db, rootId, path))?.listing ?? null,
          readChanges: (known) => readDirectoryChanges(path, known),
          readAll, visible: (listing) => publicListing(db, listing, path),
        });
      }),
      unchanged: options.check ? (path, saved) => sameNames(db, path, saved) : undefined,
    });
    return optimizeSelection(rootId, {
      active,
      discover: discovery.discover,
      validate: discovery.validate,
      names: async (path) => {
        const { listing, indexed } = await refreshCachedDirectory(db, path, rootId, signal);
        return indexed && listing.status === 'complete' && !listing.partial
          ? new Set(listing.entries.map(({ name }) => name)) : null;
      },
      index: async (plan) => {
        if (!plan.cached && plan.revision === undefined) throw new Error('Folder revision is unavailable');
        // Descendants run beside user operations, so they never start recovery work.
        const background = plan.path.length > 0;
        // Already saved: nothing is written for it, so going past it asks the database nothing more.
        if (background && plan.cached) {
          if (options.check && !signal.aborted) await prepareCover(db, rootId, plan.path);
          return { listing: plan.listing, indexed: true, recoveryPending: false, cached: true };
        }
        const indexed = await traceOptimizationStep(7, () => readAndIndex(db, plan.path, rootId, plan.cached
          ? { useCache: true, indexOnly: true, background, signal, expectedDirectoryIdentity: plan.identity ?? undefined }
          : { scannedListing: plan.listing, signal, background,
            // A changed folder replaces its saved list; the revision still refuses one that changed meanwhile.
            planned: !options.check,
            expectedDirectoryIdentity: plan.identity ?? undefined, expectedIndexRevision: plan.revision }));
        // One at a time, so a thumbnail for the screen waits for one image at most.
        if (background && indexed.indexed && !signal.aborted) await prepareCover(db, rootId, plan.path);
        return indexed;
      },
    }, signal, ready, progress);
  }), options.signal);
}
