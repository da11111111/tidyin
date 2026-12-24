import type { Dispatch, SetStateAction } from 'react';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { useLabels } from './labels';
import type { readAndIndex } from './libraryRefresh';
import type { MoveSelection } from './moveSelection';
import type { DirectoryListing } from './rootFiles';
import type { ScannedEntry } from './scanPlan';
import type { LibraryMatch } from './searchLibrary';
import type { ZipSelection } from './zipSelection';

/** What the queue has still to do, by address, so the screen can show it as done. */
export type PendingChanges = {
  /** Deleted or moved away. */
  leaving: ReadonlySet<string> | null;
  /** The new name of each. */
  renaming: ReadonlyMap<string, string> | null;
  /** Being read by an operation. */
  held: ReadonlySet<string> | null;
};
export const nothingPending: PendingChanges = { leaving: null, renaming: null, held: null };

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
  onRefreshed: (result: Awaited<ReturnType<typeof readAndIndex>>, path: readonly string[]) => void;
  /** A file the app has just made, so the screen can point it out. */
  onCreated: (folder: readonly string[], name: string) => void;
  setPendingChanges: (changes: PendingChanges) => void;
  /** Forgets what these folders showed before, and everything below the addresses that are gone. Names the
   * folder on screen if it shows any of them. */
  changedFolders: (folders: readonly (readonly string[])[], gone: readonly string[]) => readonly string[] | null;
  isShown: (path: readonly string[]) => boolean;
  setRecoveryPending: (value: boolean) => void;
  setLoading: (value: boolean) => void;
  setNotice: (value: string) => void;
  succeed: () => void;
};
