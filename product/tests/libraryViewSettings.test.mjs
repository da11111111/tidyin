import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { migrate, saveSetting } from '../src/database.ts';
import { defaultLibraryView, readLibraryView, saveLibraryView } from '../src/libraryViewSettings.ts';

async function openDb(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...p) => sqlite.prepare(sql).get(...p),
    getAllAsync: async (sql, ...p) => sqlite.prepare(sql).all(...p),
    runAsync: async (sql, ...p) => sqlite.prepare(sql).run(...p),
  };
  const db = { ...query, withExclusiveTransactionAsync: (work) => work(query) };
  await migrate(db);
  return db;
}

test('the chosen filter and sort order come back', async (t) => {
  const db = await openDb(t);
  assert.deepEqual(await readLibraryView(db), defaultLibraryView);
  const view = { filter: 'video', order: { field: 'sizeBytes', descending: false, foldersFirst: false } };
  await saveLibraryView(db, view);
  assert.deepEqual(await readLibraryView(db), view);
});

test('an unreadable saved view falls back to the default', async (t) => {
  const db = await openDb(t);
  for (const value of ['nonsense', 'video:unknown:1:1', 5]) {
    await saveSetting(db, 'libraryView', value);
    assert.deepEqual(await readLibraryView(db), defaultLibraryView);
  }
});
