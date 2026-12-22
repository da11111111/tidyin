import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { migrate } from '../src/database.ts';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';
import { withFolderSizes } from '../src/directorySnapshot.ts';
import { listVisible } from '../src/libraryOrder.ts';

test('folders sort by the total size of the files below them', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args),
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
  };
  const db = { ...query, async withExclusiveTransactionAsync(work) {
    sqlite.exec('BEGIN EXCLUSIVE;');
    try { await work(query); sqlite.exec('COMMIT;'); }
    catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
  } };
  await migrate(db);
  const folder = (name) => ({ name, kind: 'folder', stableIdentity: 'folder-' + name });
  const file = (name, sizeBytes) => ({ name, kind: 'video', stableIdentity: 'file-' + name, sizeBytes });
  const record = async (path, entries) => assert.equal(
    await recordDirectoryListing(db, { rootId: 'root', label: 'Fixture', entries }, path), true);
  await record([], [folder('a'), folder('b'), folder('empty')]);
  await record(['a'], [file('small', 10)]);
  await record(['b'], [folder('inner')]);
  await record(['b', 'inner'], [file('large', 500)]);
  await record(['empty'], []);

  const root = { status: 'complete', rootId: 'root', label: 'Fixture', entries: [folder('a'), folder('b'), folder('empty')] };
  const { entries } = await withFolderSizes(db, root, []);
  assert.deepEqual(entries.map((entry) => entry.folderSizeBytes), [10, 500, 0]);
  assert.ok(entries.every((entry) => entry.sizeBytes === undefined));
  const order = { field: 'sizeBytes', descending: true, foldersFirst: true };
  assert.deepEqual(listVisible(entries, '', order, 'all').map((item) => item.name), ['b', 'a', 'empty']);
  assert.deepEqual(listVisible(entries, '', { ...order, descending: false }, 'all').map((item) => item.name), ['empty', 'a', 'b']);
  const nested = await withFolderSizes(db, { ...root, entries: [folder('inner')] }, ['b']);
  assert.equal(nested.entries[0].folderSizeBytes, 500);
});
