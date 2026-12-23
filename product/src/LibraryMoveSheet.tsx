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
export function LibraryMoveSheet({ db, moving, path, text, setMoving, runChange }: {
  db: SQLiteDatabase;
  moving: readonly MoveSelection[];
  path: readonly string[];
  text: ReturnType<typeof useLabels>;
  setMoving: (value: null) => void;
  runChange: (entries: readonly MoveSelection[], nextName: undefined, target: readonly string[]) => void;
}) {
  return (
    <MoveSheet items={moving} start={path} text={text} onCancel={traceLibraryButton('buttonCancel', () => setMoving(null))}
      read={async (target) => (await readAndIndex(db, target, moving[0].rootId, { useCache: true })).listing}
      search={(under, name) => searchIndexedFolders(db, moving[0].rootId, under, name)}
      createFolder={async (target, name) => {
        const result = await createIndexedFolder(db, moving[0].rootId, target, name)
          .catch((error) => { reportException('index', 'createFolder', error); return 'blocked' as const; });
        return result === 'committed';
      }}
      onMove={(target) => { traceLibraryButton('buttonMoveHere', () => { setMoving(null); runChange(moving, undefined, target); })(); }} />
  );
}
