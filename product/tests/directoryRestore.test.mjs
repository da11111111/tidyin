import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { rememberDirectory, restoreDirectory } from '../src/directoryRestore.ts';
import { saveSetting } from '../src/database.ts';

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT, updated_at INTEGER)');
  return {
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
  };
}
const listing = (rootId) => ({ status: 'complete', rootId, label: 'folder', entries: [] });
const read = async (_, root) => ({ listing: listing(root) });

test('restore only the last successful path per root, including explicit return to root', async t => {
  const db = fixture(t);
  await rememberDirectory(db, listing('a'), ['one']);
  await rememberDirectory(db, listing('a'), ['写真', '🍁']);
  await rememberDirectory(db, listing('b'), ['two']);
  assert.deepEqual((await restoreDirectory(db, 'a', read)).path, ['写真', '🍁']);
  await rememberDirectory(db, listing('a'), []);
  assert.deepEqual((await restoreDirectory(db, 'a', read)).path, []);
  assert.deepEqual((await restoreDirectory(db, 'b', read)).path, ['two']);
});

test('disconnection, expired permission and missing folder preserve location for retry', async t => {
  const db = fixture(t);
  await rememberDirectory(db, listing('a'), ['photos']);
  for (const status of ['incomplete', 'unavailable', 'needs_access', 'missing']) {
    const failure = async () => ({ listing: { status } });
    await rememberDirectory(db, { status }, []);
    assert.equal((await restoreDirectory(db, null, failure)).next.listing.status, status);
    assert.equal((await restoreDirectory(db, 'a', failure)).next.listing.status, status);
  }
  await assert.rejects(restoreDirectory(db, 'a', async () => { throw new Error('offline'); }), /offline/);
  assert.deepEqual((await restoreDirectory(db, null, async () => ({ listing: listing('a') }))).path, ['photos']);
  assert.deepEqual((await restoreDirectory(db, 'a', read)).path, ['photos']);
  await assert.rejects(restoreDirectory(db, 'a', async () => ({ listing: listing('b') })), /scope changed/);
});

test('partial listings do not replace the last successfully read directory', async t => {
  const db = fixture(t);
  await rememberDirectory(db, listing('a'), ['photos']);
  await rememberDirectory(db, { ...listing('a'), partial: true }, ['other']);
  await rememberDirectory(db, { ...listing('a'), partial: true }, []);
  assert.deepEqual((await restoreDirectory(db, 'a', read)).path, ['photos']);
});

test('reject corrupt, traversal, absolute and trash paths before accessing native files', async t => {
  const db = fixture(t);
  for (const value of ['x/../b', '.', 'x//a', '/absolute', 'a\0b', '.tidyin-trash-' + 'a'.repeat(32), 7]) {
    await saveSetting(db, 'libraryDirectory.a', value);
    await restoreDirectory(db, 'a', async (segments, root) => {
      assert.deepEqual(segments, []);
      return read(segments, root);
    });
  }
});
