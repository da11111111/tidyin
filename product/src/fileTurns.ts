import type { SQLiteDatabase } from 'expo-sqlite';

type Key = Pick<SQLiteDatabase, 'withExclusiveTransactionAsync'>;
const turns = new WeakMap<Key, Promise<void>>();
const changes = new WeakMap<Key, number>();
const changing = new WeakSet<Key>();

/** One at a time for this database: reading a folder into the index, and one file being moved.
 * A read in the middle of a move would find the file at neither place, or take the move over as
 * if the app had stopped halfway. A turn must not ask for another one. */
export function takeTurn<T>(db: Key, work: () => Promise<T>): Promise<T> {
  const result = (turns.get(db) ?? Promise.resolve()).then(work);
  const settled = result.then(() => {}, () => {});
  turns.set(db, settled);
  void settled.then(() => { if (turns.get(db) === settled) turns.delete(db); });
  return result;
}

/** A turn that changes files. What was read before it no longer describes the folder. */
export function takeChangeTurn<T>(db: Key, work: () => Promise<T>): Promise<T> {
  return takeTurn(db, async () => {
    changing.add(db);
    try { return await work(); }
    finally { changing.delete(db); changes.set(db, fileChanges(db) + 1); }
  });
}

/** Goes up with every change, so a read made outside a turn can tell that it is too old. */
export function fileChanges(db: Key) { return changes.get(db) ?? 0; }

/** A file is being changed right now. */
export function changeRunning(db: Key) { return changing.has(db); }
