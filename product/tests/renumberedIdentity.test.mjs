import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '../src/database.ts';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';
import { captureDirectoryIndexRevision } from '../src/directoryIndexRevision.ts';
import { registerCoverOwner } from '../src/coverOwnerIndex.ts';
import { adoptRenumberedIdentity, currentIdentity, readWithCurrentIdentity, sameEntryIdentity } from '../src/fileIdentity.ts';

test('only the device and file numbers may differ', () => {
  assert.equal(sameEntryIdentity('folder:1:10:500:0', 'folder:1:344:500:0'), true);
  assert.equal(sameEntryIdentity('1:10:99:500:0:600:0', '1:344:99:500:0:600:0'), true);
  assert.equal(sameEntryIdentity('folder:1:10:500:0', 'folder:2:10:500:0'), true);
  for (const other of ['folder:1:10:501:0', '1:10:500:0', null]) {
    assert.equal(sameEntryIdentity('folder:1:10:500:0', other), false);
  }
  assert.equal(sameEntryIdentity('1:10:99:500:0:600:0', '1:10:98:500:0:600:0'), false);
  assert.equal(sameEntryIdentity('folder-A', 'folder-B'), false);
});

test('a renumbered listing keeps rows, saved identities and child snapshots', async (t) => {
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
  const root = (ino) => ({ rootId: 'root', label: 'Root', entries: [
    { name: 'a', kind: 'folder', stableIdentity: `folder:1:${ino}:500:0` },
  ] });
  const child = { rootId: 'root', label: 'Root', entries: [
    { name: 'p.jpg', kind: 'photo', stableIdentity: '1:20:9:500:0:600:0' },
  ] };
  await recordDirectoryListing(db, root(10), []);
  await recordDirectoryListing(db, child, ['a']);
  const before = sqlite.prepare("SELECT id, provider_id FROM items WHERE name = 'a'").get();
  const revision = await captureDirectoryIndexRevision(db, 'root', ['a'], 'folder:1:344:500:0');
  assert.equal(await recordDirectoryListing(db, root(344), []), true);
  assert.deepEqual(sqlite.prepare("SELECT id, provider_id FROM items WHERE name = 'a'").get(), before);
  assert.ok(sqlite.prepare("SELECT 1 FROM directory_snapshots WHERE path = 'a'").get());
  assert.equal(await recordDirectoryListing(db, child, ['a'], undefined, 'folder:1:344:500:0', false, revision), true);

  // A cover saved after another renumbering must not replace the folder row.
  const owner = await registerCoverOwner(query, 'root', [{ name: 'a', path: 'a', identity: 'folder:1:900:500:0' }]);
  assert.equal(owner.id, before.id);
  assert.deepEqual(owner.replaced, []);
});

test('reading uses the present number but still rejects a replaced file', async () => {
  const saved = '1:10:99:500:0:600:0';
  const renumbered = '1:344:99:500:0:600:0';
  const present = (fingerprint) => async () => ({ state: 'present', fingerprint });
  assert.equal(await currentIdentity(saved, present(renumbered)), renumbered);
  assert.equal(await currentIdentity(saved, present('1:344:98:500:0:600:0')), saved);
  assert.equal(await currentIdentity(saved, async () => { throw new Error('offline'); }), saved);

  const asked = [];
  const read = async (identity) => { asked.push(identity); return identity === renumbered ? 'image' : null; };
  assert.equal(await readWithCurrentIdentity(saved, read, present(renumbered)), 'image');
  assert.deepEqual(asked, [saved, renumbered]);
  let observed = 0;
  assert.equal(await readWithCurrentIdentity(saved, async () => 'cached', async () => { observed++; return { state: 'absent' }; }), 'cached');
  assert.equal(observed, 0);
});

test('the number that worked is remembered and tried first next time', async () => {
  const saved = '1:10:99:500:0:600:0';
  const worked = '1:344:99:500:0:600:0';
  let stored = null;
  const memory = { get: async () => stored, set: async (value) => { stored = value; } };
  const asked = [];
  const read = async (identity) => { asked.push(identity); return identity === worked ? 'image' : null; };
  let observed = 0;
  const observe = async () => { observed++; return { state: 'present', fingerprint: worked }; };
  assert.equal(await readWithCurrentIdentity(saved, read, observe, memory), 'image');
  assert.equal(await readWithCurrentIdentity(saved, read, observe, memory), 'image');
  assert.deepEqual(asked, [saved, worked, worked]);
  assert.equal(observed, 1);
  // A broken memory, or a value for a different file, falls back to the saved one.
  const broken = { get: async () => { throw new Error('closed'); }, set: async () => { throw new Error('closed'); } };
  assert.equal(await readWithCurrentIdentity(saved, read, observe, broken), 'image');
  stored = '2:1:1:1:0:1:0';
  asked.length = 0;
  await readWithCurrentIdentity(saved, read, observe, memory);
  assert.equal(asked[0], saved);
});

test('a move or delete takes over a new file number, but never a replaced file', async () => {
  const run = async (fingerprint) => {
    const writes = [];
    const identity = await adoptRenumberedIdentity({ runAsync: async (_sql, ...args) => { writes.push(args); } },
      'root', 'a.jpg', '1:10:99:500:0:600:0', async () => ({ state: 'present', fingerprint }));
    return { identity, writes };
  };
  assert.deepEqual(await run('1:344:99:500:0:600:0'), {
    identity: '1:344:99:500:0:600:0', writes: [['1:344:99:500:0:600:0', 'root', 'a.jpg', '1:10:99:500:0:600:0']],
  });
  assert.deepEqual(await run('1:344:98:500:0:600:0'), { identity: '1:10:99:500:0:600:0', writes: [] });
});
