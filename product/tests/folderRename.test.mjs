import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { migrate } from '../src/database.ts';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';

async function openFixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...p) => sqlite.prepare(sql).get(...p),
    getAllAsync: async (sql, ...p) => sqlite.prepare(sql).all(...p),
    runAsync: async (sql, ...p) => sqlite.prepare(sql).run(...p),
  };
  const db = {
    ...query,
    async withExclusiveTransactionAsync(work) {
      sqlite.exec('BEGIN EXCLUSIVE;');
      try { await work(query); sqlite.exec('COMMIT;'); } catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
    },
  };
  await migrate(db);
  const save = (names, path = []) => recordDirectoryListing(db, { rootId: 'r', label: 'r',
    entries: names.map(([name, identity, kind = 'folder']) => ({ name, stableIdentity: identity, kind })) }, path);
  const paths = () => sqlite.prepare("SELECT relative_path AS p FROM items WHERE state = 'active' ORDER BY p").all().map((row) => row.p);
  const row = (path) => sqlite.prepare("SELECT id, added_at FROM items WHERE state = 'active' AND relative_path = ?").get(path);
  return { sqlite, save, paths, row };
}

test('a folder renamed outside the app keeps its contents, and what arrives with it is saved too', async (t) => {
  const { save, paths, row } = await openFixture(t);
  assert.equal(await save([['old', 'a']]), true);
  await save([['inner', 'b']], ['old']);
  await save([['photo.jpg', 'c', 'photo']], ['old', 'inner']);
  const before = [row('old'), row('old/inner/photo.jpg')];
  assert.equal(await save([['new', 'a'], ['added', 'd']]), true);
  assert.deepEqual(paths(), ['added', 'new', 'new/inner', 'new/inner/photo.jpg']);
  assert.deepEqual([row('new'), row('new/inner/photo.jpg')], before);
});

test('two folders that swap names keep their own contents', async (t) => {
  const { save, paths, row } = await openFixture(t);
  await save([['x', 'a'], ['y', 'b']]);
  await save([['of-a', 'c', 'photo']], ['x']);
  await save([['of-b', 'd', 'photo']], ['y']);
  const ofA = row('x/of-a').id;
  assert.equal(await save([['y', 'a'], ['x', 'b']]), true);
  assert.deepEqual(paths(), ['x', 'x/of-b', 'y', 'y/of-a']);
  assert.equal(row('y/of-a').id, ofA);
});

test('a new folder may take the name a renamed one left', async (t) => {
  const { save, paths } = await openFixture(t);
  await save([['copy', 'a']]);
  await save([['of-a', 'c', 'photo']], ['copy']);
  assert.equal(await save([['copy2', 'a'], ['copy', 'b']]), true);
  assert.deepEqual(paths(), ['copy', 'copy2', 'copy2/of-a']);
});
