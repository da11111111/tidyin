import assert from 'node:assert/strict';
import test from 'node:test';

import { createDirectoryBackgroundRefresh, shouldRefreshSelectedRoot } from '../src/directoryBackgroundRefresh.ts';
import { readFreshDirectory } from '../src/directorySnapshot.ts';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('only a cached root just after selection is scanned in the background', () => {
  assert.equal(shouldRefreshSelectedRoot(true, [], true), true);
  assert.equal(shouldRefreshSelectedRoot(true, [], false, '1'), true);
  assert.equal(shouldRefreshSelectedRoot(true, ['album'], false, '1'), false);
  assert.equal(shouldRefreshSelectedRoot(true, [], false), false);
  assert.equal(shouldRefreshSelectedRoot(false, [], true), false);
});

test('publishes a refreshed directory only while its view and root remain current', async () => {
  const refresh = createDirectoryBackgroundRefresh();
  const published = [];
  const errors = [];
  const options = { root: 'root', current: () => true, activeRoot: async () => 'root',
    read: async () => ['new'], publish: (value) => published.push(value), failed: (error) => errors.push(error),
    unavailable: () => assert.fail('unexpected permission loss') };
  await refresh.run(options);
  await refresh.run({ ...options, activeRoot: async () => 'other' });
  await refresh.run({ ...options, current: () => false });
  assert.deepEqual(published, [['new']]);
  assert.deepEqual(errors, []);
});

test('navigation, operations and superseding reads abort and discard late results', async () => {
  const refresh = createDirectoryBackgroundRefresh();
  const delayed = deferred();
  const published = [];
  let signal;
  let current = true;
  const options = { root: 'root', current: () => current, activeRoot: async () => 'root',
    read: (value) => { signal = value; return delayed.promise; },
    publish: (value) => published.push(value), failed: () => assert.fail('cancelled work must be silent'),
    unavailable: () => assert.fail('cancelled work must be silent') };
  const first = refresh.run(options);
  refresh.cancel();
  assert.equal(signal.aborted, true);
  const second = refresh.run({ ...options, read: async () => 'current' });
  delayed.resolve('stale');
  await Promise.all([first, second]);
  assert.deepEqual(published, ['current']);
  const another = deferred();
  const third = refresh.run({ ...options, read: () => another.promise });
  current = false;
  another.resolve('wrong view');
  await third;
  assert.deepEqual(published, ['current']);
});

test('a failed refresh leaves the displayed data unchanged and reports only to the current view', async () => {
  const refresh = createDirectoryBackgroundRefresh();
  const displayed = ['cached'];
  const failures = [];
  const error = new Error('provider unavailable');
  const options = { root: 'root', current: () => true, activeRoot: async () => 'root',
    read: async () => { throw error; }, publish: (value) => { displayed[0] = value; },
    failed: (failure) => failures.push(failure), unavailable: () => assert.fail('unexpected permission loss') };
  await refresh.run(options);
  await refresh.run({ ...options, activeRoot: async () => 'other' });
  assert.deepEqual(displayed, ['cached']);
  assert.deepEqual(failures, [error]);
});

test('permission loss disables the current view while a different root is silently discarded', async () => {
  const refresh = createDirectoryBackgroundRefresh();
  let unavailable = 0;
  const unexpected = () => assert.fail('stale result must not publish');
  const options = { root: 'root', current: () => true, activeRoot: async () => null,
    read: async () => 'data', publish: unexpected, failed: unexpected, unavailable: () => { unavailable++; } };
  await refresh.run(options);
  await refresh.run({ ...options, activeRoot: async () => 'other' });
  await refresh.run({ ...options, read: async () => { throw new Error('access'); } });
  await refresh.run({ ...options, current: () => false });
  assert.equal(unavailable, 2);
});

test('cancelled provider reads never invalidate a newer directory snapshot', async () => {
  for (const fail of [false, true]) {
    const controller = new AbortController();
    const writes = [];
    const db = { runAsync: async (...args) => { writes.push(args); } };
    await assert.rejects(readFreshDirectory(db, 'root', [], async () => {
      controller.abort();
      if (fail) throw new Error('provider');
      return { status: 'incomplete' };
    }, controller.signal));
    assert.deepEqual(writes, []);
  }
});
