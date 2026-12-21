import type { SQLiteDatabase } from 'expo-sqlite';

import { measurePerformance } from './diagnostics';
import { readAndIndex } from './libraryRefresh';
import { optimizeSelection } from './optimizeDirectories';
import { hasCompleteDirectorySnapshots } from './directorySnapshot';
import { activeRootId, validateDirectory } from './rootFiles';
import { findReusableDirectory } from './selectedDirectoryReuse';

/** Reuse a fully indexed selection only while its scope and access still match. */
export function reuseSelectedDirectory(db: SQLiteDatabase, previousRoot: string | null, root: string, signal: AbortSignal) {
  return findReusableDirectory(previousRoot, root, signal, {
    activeRoot: activeRootId,
    validateRoot: () => validateDirectory(root, [], null),
    readRoot: () => readAndIndex(db, [], root, { useCache: true, indexOnly: true, signal }),
    completeSnapshots: () => hasCompleteDirectorySnapshots(db, root),
  });
}

/** Index the selected root and every reachable descendant through one workflow. */
export function optimizeSelectedDirectory(db: SQLiteDatabase, rootId: string, options: {
  signal: AbortSignal;
  progressId: string;
  onProgress: (completed: number) => void;
}) {
  return measurePerformance('descendantOptimization', async () => {
    const rootAccessible = await validateDirectory(rootId, [], null);
    return optimizeSelection(
      (path, expectedRoot) => readAndIndex(db, path, expectedRoot ?? rootId, {
        useCache: !!path.length || rootAccessible, signal: options.signal, progressId: path.length ? undefined : options.progressId,
      }),
      options.signal, options.onProgress,
    );
  });
}
