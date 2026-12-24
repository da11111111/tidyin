import type { SQLiteDatabase } from 'expo-sqlite';

import { reportException } from './diagnostics.ts';
import type { useLabels } from './labels';
import { createIndexedFolder } from './libraryIndex';
import { traceLibraryButton } from './libraryInteractionTrace';
import { readAndIndex } from './libraryRefresh';
import { MoveSheet } from './MoveSheet';
import type { MoveSelection } from './moveSelection';
import { searchIndexedFolders } from './searchFolders';

/** Connects the move sheet to the library's files. */
export function LibraryMoveSheet({ db, moving, path, text, inUse, setMoving, runChange }: {
  db: SQLiteDatabase;
  moving: readonly MoveSelection[];
  path: readonly string[];
  text: ReturnType<typeof useLabels>;
  /** An operation still to finish has this folder, so nothing can be put into it. */
  inUse: (path: readonly string[]) => boolean;
  setMoving: (value: null) => void;
  runChange: (entries: readonly MoveSelection[], nextName: undefined, target: readonly string[]) => void;
}) {
  return (
    <MoveSheet items={moving} start={path} text={text} onCancel={traceLibraryButton('buttonCancel', () => setMoving(null))}
      read={async (target) => {
        const { listing } = await readAndIndex(db, target, moving[0].rootId, { useCache: true });
        return listing.status !== 'complete' ? listing
          : { ...listing, entries: listing.entries.filter((entry) => !inUse([...target, entry.name])) };
      }}
      search={async (under, name) => (await searchIndexedFolders(db, moving[0].rootId, under, name))
        .filter((match) => !inUse(match.path))}
      createFolder={async (target, name) => {
        const result = await createIndexedFolder(db, moving[0].rootId, target, name)
          .catch((error) => { reportException('index', 'createFolder', error); return 'blocked' as const; });
        return result === 'committed';
      }}
      onMove={(target) => { traceLibraryButton('buttonMoveHere', () => { setMoving(null); runChange(moving, undefined, target); })(); }} />
  );
}
