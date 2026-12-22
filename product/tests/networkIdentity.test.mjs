import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '../src/database.ts';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';
import { networkIdentity, sameEntryIdentity } from '../src/fileIdentity.ts';
import { favoriteIndexedEntry } from '../src/mediaIndex.ts';
import { adoptNetworkIdentities, adoptNetworkIdentitiesOnce } from '../src/networkIdentities.ts';
import { recordMovePlan } from '../src/operationJournal.ts';
import { runFileMove } from '../src/runFileMove.ts';

function open(t) {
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
  return { sqlite, db };
}

/** A share that hands out another file number on every look, as SMB does.
 * `stable` is the native rule of F20; the move compares exactly, as Swift does. */
function share(stable) {
  let number = 100;
  const files = new Map([['a.jpg', 9]]);
  const identity = (path) => {
    const value = `1:${number++}:${files.get(path)}:500:0:600:0`;
    return stable ? networkIdentity(value) : value;
  };
  return {
    files, identity,
    observeFile: async (_root, path) => files.has(path) ? { state: 'present', fingerprint: identity(path) } : { state: 'absent' },
    moveExclusive: async (_root, { source, destination, fingerprint }) => {
      if (identity(source) !== fingerprint) throw new Error('source changed');
      files.set(destination, files.get(source));
      files.delete(source);
    },
  };
}

async function move(t, stable) {
  const { sqlite, db } = open(t);
  await migrate(db);
  const files = share(stable);
  const listed = files.identity('a.jpg');
  await recordDirectoryListing(db, { rootId: 'root', label: 'Root', entries: [
    { name: 'a.jpg', kind: 'photo', stableIdentity: listed },
  ] }, []);
  const item = sqlite.prepare('SELECT id, provider_id AS identity FROM items').get();
  await recordMovePlan(db, { id: 'op', rootId: 'root', now: 1, items: [
    { id: 'step', itemId: item.id, source: 'a.jpg', destination: 'b.jpg', fingerprint: item.identity },
  ] });
  return { outcome: await runFileMove(db, { operation: 'op', item: 'step' }, files), files };
}

test('only the network rule survives a share that renumbers on every look', async (t) => {
  assert.notEqual((await move(t, false)).outcome, 'committed');
  const stable = await move(t, true);
  assert.equal(stable.outcome, 'committed');
  assert.deepEqual([...stable.files.files.keys()], ['b.jpg']);
});

test('the network form keeps everything but the file number', () => {
  assert.equal(networkIdentity('1:4521:9:500:0:600:0'), '0:0:9:500:0:600:0');
  assert.equal(networkIdentity('folder:1:4521:500:0'), 'folder:0:0:500:0');
  for (const other of ['folder-A', 'a:b:c:d:e:f:g', '1:2:3']) assert.equal(networkIdentity(other), other);
  assert.equal(sameEntryIdentity('1:4521:9:500:0:600:0', '0:0:9:500:0:600:0'), true);
  // A reconnected share reports another device number.
  assert.equal(sameEntryIdentity('1:4521:9:500:0:600:0', '7:88:9:500:0:600:0'), true);
});

test('saved identities are converted once without losing complete-scan markers', async (t) => {
  const { sqlite, db } = open(t);
  await migrate(db);
  await recordDirectoryListing(db, { rootId: 'root', label: 'Root', entries: [
    { name: 'a', kind: 'folder', stableIdentity: 'folder:1:10:500:0' },
  ] }, []);
  await recordDirectoryListing(db, { rootId: 'root', label: 'Root', entries: [
    { name: 'p.jpg', kind: 'photo', stableIdentity: '1:20:9:500:0:600:0' },
  ] }, ['a']);
  const markers = () => sqlite.prepare('SELECT path FROM directory_snapshots ORDER BY path').all().map((row) => row.path);
  const before = markers();
  assert.ok(before.length >= 2);
  assert.equal(await adoptNetworkIdentities(db, 'root'), 2);
  assert.deepEqual(sqlite.prepare('SELECT provider_id AS id FROM items ORDER BY relative_path').all().map((row) => row.id),
    ['folder:0:0:500:0', '0:0:9:500:0:600:0']);
  assert.deepEqual(markers(), before);
  assert.equal(await adoptNetworkIdentities(db, 'root'), 0);
});

test('saved identities follow the form the installed native module reports', async (t) => {
  const { sqlite, db } = open(t);
  await migrate(db);
  await recordDirectoryListing(db, { rootId: 'root', label: 'Root', entries: [
    { name: 'p.jpg', kind: 'photo', stableIdentity: '0:0:9:500:0:600:0' },
  ] }, []);
  // A build without the device rule still reports the share's device number.
  const observe = async () => ({ state: 'present', fingerprint: '7:0:9:500:0:600:0' });
  await adoptNetworkIdentitiesOnce(db, 'root', async () => true, observe);
  assert.equal(sqlite.prepare('SELECT provider_id AS id FROM items').get().id, '7:0:9:500:0:600:0');
  // Saving a favorite must not depend on the numbers SMB hands out.
  assert.equal(await favoriteIndexedEntry(db, 'root', 'p.jpg', '8:0:9:500:0:600:0', 1), true);
});
