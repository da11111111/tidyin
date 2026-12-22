import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '../src/database.ts';
import { restoreDetachedMarks } from '../src/detachedMarks.ts';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';
import { favoriteIndexedEntry, getFavorites } from '../src/mediaIndex.ts';

test('marks left on a replaced row return to the current row of the same file', async (t) => {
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
  await recordDirectoryListing(db, { rootId: 'root', label: 'Root', entries: [
    { name: 'p.jpg', kind: 'photo', stableIdentity: '1:1:9:500:0:600:0' },
    { name: 'q.jpg', kind: 'photo', stableIdentity: '1:2:9:500:0:600:0' },
  ] }, []);
  for (const [name, identity] of [['p.jpg', '1:1:9:500:0:600:0'], ['q.jpg', '1:2:9:500:0:600:0']]) {
    assert.equal(await favoriteIndexedEntry(db, 'root', name, identity, 1), true);
  }
  // Both rows are replaced: p is the same file, q now has another size.
  const rows = sqlite.prepare('SELECT * FROM items ORDER BY name').all();
  sqlite.exec("UPDATE items SET state = 'missing_pending';");
  for (const [index, identity] of ['2:7:9:500:0:600:0', '2:8:10:500:0:600:0'].entries()) {
    const row = { ...rows[index], id: `new-${index}`, provider_id: identity, state: 'active' };
    sqlite.prepare(`INSERT INTO items (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
      .run(...Object.values(row));
  }
  assert.equal((await getFavorites(db, 'root', 10)).length, 0);
  assert.equal(await restoreDetachedMarks(db, 'root'), 1);
  assert.deepEqual((await getFavorites(db, 'root', 10)).map((row) => row.id), ['new-0']);
  assert.equal(await restoreDetachedMarks(db, 'root'), 0);
});

async function open(t) {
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
  return { sqlite, db };
}

const list = (db, rootId, entries) => recordDirectoryListing(db, { rootId, label: 'Root', entries: entries.map(
  ([name, stableIdentity]) => ({ name, kind: 'photo', stableIdentity })) }, []);

test('selecting the folder again keeps favorites and history of the same files', async (t) => {
  const { sqlite, db } = await open(t);
  await list(db, 'first', [['p.jpg', '1:1:9:500:0:600:0'], ['q.jpg', '1:2:9:500:0:600:0']]);
  for (const [name, identity] of [['p.jpg', '1:1:9:500:0:600:0'], ['q.jpg', '1:2:9:500:0:600:0']]) {
    await favoriteIndexedEntry(db, 'first', name, identity, 1);
  }
  // The same folder chosen again; q.jpg there is now a different file.
  await list(db, 'second', [['p.jpg', '3:8:9:500:0:600:0'], ['q.jpg', '3:9:11:700:0:800:0']]);
  await restoreDetachedMarks(db, 'second');
  assert.deepEqual((await getFavorites(db, 'second', 10)).map((row) => row.name), ['p.jpg']);
  assert.deepEqual((await getFavorites(db, 'first', 10)).map((row) => row.name), ['q.jpg']);
  // Removing it afterwards must stay removed.
  sqlite.exec("DELETE FROM favorites WHERE item_id IN (SELECT id FROM items WHERE root_id = 'second');");
  await restoreDetachedMarks(db, 'second');
  assert.equal((await getFavorites(db, 'second', 10)).length, 0);
});
