import type { SQLiteDatabase } from 'expo-sqlite';

import { measurePerformance, reportDiagnostic, reportException } from './diagnostics';
import { createBackgroundScan } from './backgroundScan';
import { readPublicDirectory } from './archiveDisposal';
import { readAndIndex, refreshCachedDirectory } from './libraryRefresh';
import { optimizeSelection } from './optimizeDirectories';
import { hasCompleteDirectorySnapshots, readDirectorySnapshot } from './directorySnapshot';
import { activeRootId, getThumbnail, observeFile, validateDirectory } from './rootFiles';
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

/** Reuse a folder organized before, while it is the selected one and can still be read. */
export async function reuseSelectedDirectory(db: SQLiteDatabase, root: string, signal: AbortSignal) {
  const saved = await findReusableDirectory(root, signal, {
    activeRoot: activeRootId,
    validateRoot: () => validateDirectory(root, [], null),
    readRoot: () => readAndIndex(db, [], root, { useCache: true, indexOnly: true, signal }),
    completeSnapshots: () => hasCompleteDirectorySnapshots(db, root),
  });
  // Nothing is left to organize, and a scan of the folder just left must not stay behind.
  if (saved) folderScan.cancel();
  return saved;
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
      read: (path) => traceOptimizationStep(6, () => readPublicDirectory(db, path, path.length ? undefined : options.progressId)),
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
        if (background && plan.cached) return { listing: plan.listing, indexed: true, recoveryPending: false, cached: true };
        const indexed = await traceOptimizationStep(7, () => readAndIndex(db, plan.path, rootId, plan.cached
          ? { useCache: true, indexOnly: true, background, signal, expectedDirectoryIdentity: plan.identity ?? undefined }
          : { scannedListing: plan.listing, signal, planned: true, background,
            expectedDirectoryIdentity: plan.identity ?? undefined, expectedIndexRevision: plan.revision }));
        // One at a time, so a thumbnail for the screen waits for one image at most.
        if (background && indexed.indexed && !signal.aborted) await prepareCover(db, rootId, plan.path);
        return indexed;
      },
    }, signal, ready, progress);
  }), options.signal);
}
