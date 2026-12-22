import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '../src/database.ts';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';
import { captureDirectoryIndexRevision } from '../src/directoryIndexRevision.ts';

test('planned index rejects changed identities and concurrent snapshots atomically', async (t) => {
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
  const root = { rootId: 'root', label: 'Root', entries: [
    { name: 'a', kind: 'folder', stableIdentity: 'folder-A' },
  ] };
  const child = { rootId: 'root', label: 'Root', entries: [
    { name: 'image.jpg', kind: 'photo', stableIdentity: 'photo-A' },
  ] };
  assert.equal(await recordDirectoryListing(db, root, []), true);
  assert.equal(await recordDirectoryListing(db, child, ['a'], undefined, 'folder-B', true), false);
  assert.equal(sqlite.prepare("SELECT 1 FROM directory_snapshots WHERE path = 'a'").get(), undefined);
  assert.equal(await recordDirectoryListing(db, child, ['a'], undefined, 'folder-A', true), true);
  assert.equal(await recordDirectoryListing(db, { ...child, entries: [] }, ['a'], undefined, 'folder-A', true), false);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM items WHERE relative_path = 'a/image.jpg' AND state = 'active'").get().count, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM directory_snapshots WHERE path = 'a'").get().count, 1);
});

test('a concurrent unmarked index update cannot be overwritten by a discovered listing', async (t) => {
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
  const root = { rootId: 'root', label: 'Root', entries: [
    { name: 'a', kind: 'folder', stableIdentity: 'A' },
  ] };
  const listing = { ...root, entries: [{ name: 'old.jpg', kind: 'photo', stableIdentity: 'old' }] };
  await recordDirectoryListing(db, root, []);
  const revision = await captureDirectoryIndexRevision(db, 'root', ['a'], 'A');
  const parent = sqlite.prepare("SELECT id FROM items WHERE relative_path = 'a'").get().id;
  sqlite.prepare(`INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
    VALUES ('new', 'root', ?, 'photo', 'new.jpg', 'a/new.jpg', 'new', 1, 'active', 1)`).run(parent);
  assert.equal(sqlite.prepare("SELECT 1 FROM directory_snapshots WHERE path = 'a'").get(), undefined);
  assert.equal(await recordDirectoryListing(db, listing, ['a'], undefined, 'A', true, revision), false);
  assert.equal(sqlite.prepare("SELECT state FROM items WHERE id = 'new'").get().state, 'active');
  assert.equal(sqlite.prepare("SELECT 1 FROM items WHERE name = 'old.jpg'").get(), undefined);

  const nestedRevision = await captureDirectoryIndexRevision(db, 'root', ['a', 'nested'], 'N');
  await recordDirectoryListing(db, { ...root, entries: [{ name: 'nested', kind: 'folder', stableIdentity: 'N' }] }, ['a']);
  assert.equal(await recordDirectoryListing(db, { ...root, entries: [] }, ['a', 'nested'],
    undefined, 'N', true, nestedRevision), true);

  // A scan of a would mark nested and all its descendants missing. Another
  // writer adding a row under nested must invalidate the captured revision.
  sqlite.exec("DELETE FROM directory_snapshots WHERE path = 'a';");
  const parentRevision = await captureDirectoryIndexRevision(db, 'root', ['a'], 'A');
  const nested = sqlite.prepare("SELECT id FROM items WHERE relative_path = 'a/nested'").get().id;
  sqlite.prepare(`INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
    VALUES ('deep', 'root', ?, 'photo', 'deep.jpg', 'a/nested/deep.jpg', 'deep-id', 1, 'active', 1)`).run(nested);
  assert.equal(await recordDirectoryListing(db, { ...root, entries: [] }, ['a'],
    undefined, 'A', true, parentRevision), false);
  assert.equal(sqlite.prepare("SELECT state FROM items WHERE id = 'deep'").get().state, 'active');
  assert.equal(sqlite.prepare("SELECT state FROM items WHERE id = ?").get(nested).state, 'active');

  const accessRevision = await captureDirectoryIndexRevision(db, 'root', ['a', 'nested'], 'N');
  sqlite.exec("UPDATE roots SET access_state = 'inaccessible' WHERE id = 'root';");
  assert.equal(await recordDirectoryListing(db, { ...root, entries: [] }, ['a', 'nested'],
    undefined, 'N', true, accessRevision), false);
  assert.equal(sqlite.prepare("SELECT access_state FROM roots WHERE id = 'root'").get().access_state, 'inaccessible');
});
