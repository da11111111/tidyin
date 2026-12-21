import type { SQLiteDatabase } from 'expo-sqlite';

import { measurePerformance } from './diagnostics';
import { readAndIndex } from './libraryRefresh';
import { optimizeSelection } from './optimizeDirectories';

/** Index the selected root and every reachable descendant through one workflow. */
export function optimizeSelectedDirectory(db: SQLiteDatabase, rootId: string, options: {
  signal: AbortSignal;
  progressId: string;
  onProgress: (completed: number) => void;
}) {
  return measurePerformance('descendantOptimization', () => optimizeSelection(
    (path, expectedRoot) => readAndIndex(db, path, expectedRoot ?? rootId, {
      useCache: true, signal: options.signal, progressId: path.length ? undefined : options.progressId,
    }),
    options.signal, options.onProgress,
  ));
}
