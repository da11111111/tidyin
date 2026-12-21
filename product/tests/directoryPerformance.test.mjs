import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import test from 'node:test';

import { migrate } from '../src/database.ts';
import { applyDirectoryScan } from '../src/directoryIndex.ts';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';
import { hasCompleteDirectorySnapshots, invalidateDirectoryListing, readDirectorySnapshot, readDirectorySnapshotIdentity, readFreshDirectory } from '../src/directorySnapshot.ts';
import { directoryVisitEpoch } from '../src/directoryVisitEpoch.ts';
import { createDirectoryVisitCache } from '../src/directoryVisitCache.ts';
import { createThumbnailRequests } from '../src/thumbnailRequests.ts';
import { handoffPartialSelection, takePartialSelection } from '../src/selectionListing.ts';

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  let calls = 0;
  let fail = false;
  let afterWrite = () => {};
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...args) => { calls++; return sqlite.prepare(sql).get(...args); },
    getAllAsync: async (sql, ...args) => { calls++; return sqlite.prepare(sql).all(...args); },
    runAsync: async (sql, ...args) => {
      calls++;
      if (fail && sql.includes('INSERT INTO items')) throw new Error('injected write failure');
      const result = sqlite.prepare(sql).run(...args);
      afterWrite(sql);
      return result;
    },
  };
  const db = { ...query, async withExclusiveTransactionAsync(work) {
    sqlite.exec('BEGIN EXCLUSIVE;');
    try { await work(query); sqlite.exec('COMMIT;'); }
    catch (error) { sqlite.exec('ROLLBACK;'); throw error; }
  } };
  return { db, sqlite, calls: () => calls, fail: () => { fail = true; }, onWrite: (callback) => { afterWrite = callback; } };
}

function listing(count) {
  return { rootId: 'root', label: 'Fixture', entries: Array.from({ length: count }, (_, index) => ({
    name: 'item-' + index, kind: 'photo', stableIdentity: 'identity-' + index,
  })) };
}

for (const count of [100, 1000, 10000]) {
  test('bulk index and snapshot for ' + count + ' items', async (t) => {
    const { db, calls } = fixture(t);
    await migrate(db);
    const input = listing(count);
    let previous = calls();
    let start = performance.now();
    assert.equal(await recordDirectoryListing(db, input, []), true);
    const initial = { ms: Math.round(performance.now() - start), calls: calls() - previous };
    assert.ok(initial.calls < Math.ceil(count / 20) + 12, 'bounded statements on initial scan');
    previous = calls(); start = performance.now();
    assert.equal(await recordDirectoryListing(db, input, []), true);
    const repeat = { ms: Math.round(performance.now() - start), calls: calls() - previous };
    assert.ok(repeat.calls <= 8, 'unchanged rows are not rewritten');
    previous = calls(); start = performance.now();
    const cached = await readDirectorySnapshot(db, 'root', []);
    const cache = { ms: Math.round(performance.now() - start), calls: calls() - previous };
    assert.equal(cached?.listing.entries.length, count);
    assert.equal(cache.calls, 2);
    t.diagnostic(JSON.stringify({ count, initial, repeat, cache }));
  });
}

test('empty snapshots, folder identity, invalidation and root isolation', async (t) => {
  const { db, sqlite } = fixture(t);
  await migrate(db);
  const root = { rootId: 'root', label: 'Fixture', entries: [
    { name: 'folder', kind: 'folder', stableIdentity: 'folder-id' },
  ] };
  assert.equal(await recordDirectoryListing(db, root, []), true);
  assert.equal(await recordDirectoryListing(db, { ...root, entries: [] }, ['folder']), true);
  const empty = await readDirectorySnapshot(db, 'root', ['folder']);
  assert.equal(empty?.identity, 'folder-id');
  assert.deepEqual(empty?.listing.entries, []);
  assert.equal(await readDirectorySnapshot(db, 'other', ['folder']), null);
  assert.equal(await readDirectorySnapshot(db, 'root', ['..']), null);
  sqlite.exec("UPDATE items SET state = 'trashed' WHERE name = 'folder';");
  assert.equal(await readDirectorySnapshot(db, 'root', []), null);
  assert.equal(await readDirectorySnapshot(db, 'root', ['folder']), null);
});

test('same-root reuse requires every folder marker and mutations invalidate visits without discarding unrelated snapshots', async (t) => {
  const { db } = fixture(t);
  await migrate(db);
  const root = { rootId: 'root', label: 'Fixture', entries: [
    { name: 'folder', kind: 'folder', stableIdentity: 'folder-id' },
  ] };
  assert.equal(await hasCompleteDirectorySnapshots(db, 'root'), false);
  await recordDirectoryListing(db, root, []);
  assert.equal(await hasCompleteDirectorySnapshots(db, 'root'), false);
  await recordDirectoryListing(db, { ...root, entries: [] }, ['folder']);
  assert.equal(await hasCompleteDirectorySnapshots(db, 'root'), true);
  assert.equal((await readDirectorySnapshotIdentity(db, 'root', ['folder']))?.identity, 'folder-id');
  assert.equal(await readDirectorySnapshotIdentity(db, 'other', ['folder']), null);
  const epoch = directoryVisitEpoch();
  const visits = createDirectoryVisitCache();
  visits.remember([], { listing: { status: 'complete', ...root }, indexed: true, recoveryPending: false, cached: true }, epoch);
  await invalidateDirectoryListing(db, 'root', []);
  assert.notEqual(directoryVisitEpoch(), epoch);
  assert.equal(visits.get([], directoryVisitEpoch()), undefined);
  assert.equal(await hasCompleteDirectorySnapshots(db, 'root'), false);
  assert.equal(await readDirectorySnapshotIdentity(db, 'root', []), null);
  assert.equal((await readDirectorySnapshotIdentity(db, 'root', ['folder']))?.identity, 'folder-id');
  await recordDirectoryListing(db, root, []);
  assert.equal(await hasCompleteDirectorySnapshots(db, 'root'), true);
});

test('bulk swaps preserve identities and failed writes roll back markers and rows', async (t) => {
  const first = fixture(t);
  await migrate(first.db);
  const input = listing(2);
  await recordDirectoryListing(first.db, input, []);
  const before = first.sqlite.prepare('SELECT id, provider_id FROM items').all();
  const swapped = { ...input, entries: input.entries.map((entry, index) => ({
    ...entry, name: input.entries[1 - index].name,
  })) };
  await recordDirectoryListing(first.db, swapped, []);
  const after = first.sqlite.prepare('SELECT id, provider_id FROM items').all();
  assert.deepEqual(after, before);
  const scope = { rootId: 'root', parentId: null };
  assert.deepEqual(await applyDirectoryScan(first.db, scope, { entries: [], complete: false }, {
    createId: () => 'unused', now: 1,
  }), { status: 'deferred', reason: 'provider' });
  first.fail();
  await assert.rejects(recordDirectoryListing(first.db, listing(3), []), /injected write failure/);
  assert.equal((await readDirectorySnapshot(first.db, 'root', []))?.listing.entries.length, 2);
  assert.equal(first.sqlite.prepare('SELECT COUNT(*) AS count FROM items').get().count, 2);
});

test('a failed or rejected refresh invalidates only the marker and preserves indexed items', async (t) => {
  const { db, sqlite } = fixture(t);
  await migrate(db);
  await recordDirectoryListing(db, listing(2), []);
  assert.equal((await readFreshDirectory(db, 'root', [], async () => ({ status: 'incomplete' }))).status, 'incomplete');
  assert.equal(await readDirectorySnapshot(db, 'root', []), null);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM items').get().count, 2);
  await recordDirectoryListing(db, listing(2), []);
  await readFreshDirectory(db, 'root', [], async () => ({ status: 'complete', ...listing(1), partial: true }));
  assert.equal(await readDirectorySnapshot(db, 'root', []), null);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM items').get().count, 2);
  await recordDirectoryListing(db, listing(2), []);
  await assert.rejects(readFreshDirectory(db, 'root', [], async () => { throw new Error('provider'); }), /provider/);
  assert.equal(await readDirectorySnapshot(db, 'root', []), null);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM items').get().count, 2);
});

test('thumbnail requests share work and discard cancelled queued work', async () => {
  const calls = [];
  const releases = [];
  const request = createThumbnailRequests((...args) => {
    calls.push(args[1]);
    return new Promise((resolve) => releases.push(() => resolve(args[1])));
  });
  const live = new AbortController();
  const cancelled = new AbortController();
  const args = (path) => ['root', path, 'id', false, 0];
  const first = request(args('one'), live.signal);
  const duplicate = request(args('one'), live.signal);
  const second = request(args('two'), live.signal);
  const third = request(args('three'), cancelled.signal);
  cancelled.abort();
  assert.deepEqual(calls, ['one', 'two']);
  releases[0](); releases[1]();
  assert.deepEqual(await Promise.all([first, duplicate, second, third]), ['one', 'one', 'two', null]);
  assert.deepEqual(calls, ['one', 'two']);
});

test('partial selection handoff is one-time and complete results are never retained', () => {
  const partial = { status: 'complete', ...listing(2), partial: true };
  handoffPartialSelection(partial);
  assert.equal(takePartialSelection(), partial);
  assert.equal(takePartialSelection(), undefined);
  handoffPartialSelection({ status: 'complete', ...listing(2) });
  assert.equal(takePartialSelection(), undefined);
});

test('a cancelled scan rolls back its rows and snapshot', async (t) => {
  const { db, sqlite, onWrite } = fixture(t);
  await migrate(db);
  await recordDirectoryListing(db, listing(2), []);
  const request = new AbortController();
  onWrite((sql) => { if (sql.includes('INSERT INTO directory_snapshots')) request.abort(); });
  await assert.rejects(recordDirectoryListing(db, listing(3), [], request.signal), /cancelled/);
  assert.equal((await readDirectorySnapshot(db, 'root', []))?.listing.entries.length, 2);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM items').get().count, 2);
});
