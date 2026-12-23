import type { Dispatch, SetStateAction } from 'react';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { useLabels } from './labels';
import type { readAndIndex } from './libraryRefresh';
import type { MoveSelection } from './moveSelection';
import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import type { ZipSelection } from './zipSelection';

/** What the library screen lends to the file actions. Each action hook takes only
 * the part of it that it uses. */
export type FileActionContext = {
  db: SQLiteDatabase;
  text: ReturnType<typeof useLabels>;
  path: readonly string[];
  listing: DirectoryListing;
  indexed: boolean;
  restoringTrash: readonly string[];
  clearRestoringTrash: () => void;
  inFlight: { current: boolean };
  selected: readonly ZipSelection[] | null;
  selection: (item: ScannedEntry | LibraryMatch) => ZipSelection | null;
  setSelected: Dispatch<SetStateAction<readonly ZipSelection[] | null>>;
  setMoving: Dispatch<SetStateAction<readonly MoveSelection[] | null>>;
  setListing: (value: DirectoryListing) => void;
  setIndexed: (value: boolean) => void;
  onRefreshed: (result: Awaited<ReturnType<typeof readAndIndex>>) => void;
  /** A file the app has just made, so the screen can point it out. */
  onCreated: (folder: readonly string[], name: string) => void;
  setLeavingPaths: (paths: ReadonlySet<string> | null) => void;
  setRecoveryPending: (value: boolean) => void;
  setLoading: (value: boolean) => void;
  setNotice: (value: string) => void;
  succeed: () => void;
};
