import assert from 'node:assert/strict';
import test from 'node:test';
import { optimizeSelection, sameDiscoveredFolders, SelectedDirectoryDiscoveryError } from '../src/optimizeDirectories.ts';
import { createSelectedDirectoryDiscovery } from '../src/selectedDirectoryDiscovery.ts';
import { setDiagnosticSink } from '../src/diagnostics.ts';

const folder = (name, stableIdentity = name) => ({ name, stableIdentity, kind: 'folder' });
const listing = (entries, rootId = 'root') => ({ status: 'complete', rootId, label: 'root', entries });
const indexed = (listing) => ({ listing, indexed: true, recoveryPending: false });
const signal = () => new AbortController().signal;

function harness(tree, overrides = {}) {
  const events = [];
  const ports = {
    active: async () => true,
    discover: async (path, identity) => {
      const key = path.join('/');
      events.push(['discover', key, identity]);
      return { listing: tree[key], cached: key === '' };
    },
    validate: async (plan) => { events.push(['validate', plan.path.join('/')]); return true; },
    index: async (plan) => { events.push(['index', plan.path.join('/'), plan.cached]); return indexed(plan.listing); },
    ...overrides,
  };
  return { ports, events, run: (abort = signal(), ready) => optimizeSelection('root', ports, abort, ready) };
}

test('the top level is usable before any descendant is read, then each folder is indexed as read', async () => {
  const h = harness({
    '': listing([folder('a'), folder('b')]),
    a: listing([folder('child')]), b: listing([]), 'a/child': listing([]),
  });
  const result = await h.run(undefined, () => h.events.push(['ready']));
  assert.equal(result.complete, true);
  assert.deepEqual(h.events.filter(([kind]) => kind !== 'validate').map(([kind, path]) => [kind, path]), [
    ['discover', ''], ['index', ''], ['ready', undefined],
    ['discover', 'a'], ['index', 'a'], ['discover', 'b'], ['index', 'b'],
    ['discover', 'a/child'], ['index', 'a/child'],
  ]);
});

test('partial, inaccessible, duplicate and cyclic folders never claim completion', async () => {
  for (const child of [
    { ...listing([folder('unknown')]), partial: true },
    { status: 'needs_access' },
    listing([], 'other'),
    listing([folder('alias', 'a')]),
    listing([folder('missing', null)]),
  ]) {
    const h = harness({ '': listing([folder('a'), folder('b')]), a: child, b: listing([]) });
    const result = await h.run();
    assert.equal(result.complete, false);
    assert.equal(h.events.some(([kind, path]) => kind === 'index' && path === 'b'), true);
  }
});

test('root partial listing is handed to existing partial handling without a total', async () => {
  const h = harness({ '': { ...listing([folder('a')]), partial: true } });
  const result = await h.run();
  assert.equal(result.complete, false);
  assert.equal(result.root.listing.partial, true);
  assert.equal(h.events.filter(([kind]) => kind === 'discover').length, 1);
});

test('changed identity, failed validation or failed index blocks that subtree and never reaches 100%', async () => {
  for (const failure of ['identity', 'validationError', 'index']) {
    const h = harness({ '': listing([folder('a'), folder('b')]), a: listing([folder('child')]),
      b: listing([]), 'a/child': listing([]) });
    h.ports.validate = async (plan) => {
      if (plan.path.join('/') === 'a' && failure === 'validationError') throw new Error('database');
      return failure !== 'identity' || plan.path.join('/') !== 'a';
    };
    const original = h.ports.index;
    h.ports.index = async (plan) => {
      if (failure === 'index' && plan.path.join('/') === 'a') throw new Error('index failed');
      return original(plan);
    };
    assert.equal((await h.run()).complete, false);
    assert.equal(h.events.some(([kind, path]) => kind === 'index' && path === 'a/child'), false);
  }
});

test('cancellation or scope changes stop discovery and prevent further commits', async () => {
  for (const phase of ['discover', 'index']) {
    const controller = new AbortController();
    const h = harness({ '': listing([folder('a')]), a: listing([]) });
    const original = h.ports[phase];
    h.ports[phase] = async (...args) => {
      const value = await original(...args);
      controller.abort();
      return value;
    };
    await assert.rejects(h.run(controller.signal), /cancelled|scope changed/);
    if (phase === 'discover') assert.equal(h.events.some(([kind]) => kind === 'index'), false);
  }
  const h = harness({ '': listing([folder('a')]), a: listing([]) });
  let active = true;
  const discover = h.ports.discover;
  h.ports.active = async () => active;
  h.ports.discover = async (...args) => { const result = await discover(...args); active = false; return result; };
  await assert.rejects(h.run(), /scope changed/);
  assert.equal(h.events.some(([kind]) => kind === 'index'), false);
});

test('folder comparisons detect changes without depending on listing order', () => {
  assert.equal(sameDiscoveredFolders(listing([folder('a'), folder('b')]), listing([folder('b'), folder('a')])), true);
  assert.equal(sameDiscoveredFolders(listing([folder('a')]), listing([folder('a', 'new')])), false);
});

test('snapshot discovery avoids provider reads and rejects replaced or changed folders', async () => {
  let identity = 'A';
  let saved = { identity: 'A', listing: listing([folder('child')]) };
  let reads = 0;
  let active = true;
  const discovery = createSelectedDirectoryDiscovery({
    active: async () => active, signal: signal(),
    validateIdentity: async (_path, expected) => expected === identity,
    snapshot: async () => saved,
    revision: async () => 'revision',
    read: async () => { reads++; identity = 'B'; return listing([]); },
  });
  const found = await discovery.discover(['a'], 'A');
  assert.equal(found.cached, true);
  assert.equal(reads, 0);
  const plan = { ...found, path: ['a'], identity: 'A' };
  assert.equal(await discovery.validate(plan), true);
  saved = { identity: 'A', listing: listing([folder('other')]) };
  assert.equal(await discovery.validate(plan), false);
  saved = null;
  await assert.rejects(discovery.discover(['a'], 'A'), /identity changed/);
  assert.equal(reads, 1);
  assert.equal(await discovery.validate({ ...plan, cached: false }), false);
  active = false;
  await assert.rejects(discovery.discover(['a'], 'B'), /scope changed/);
});

test('repeated discovery errors are reported once per stage without folder names', async () => {
  const diagnostics = [];
  setDiagnosticSink((...entry) => diagnostics.push(entry));
  const h = harness({ '': listing([folder('a'), folder('b'), folder('c')]) });
  h.ports.discover = async (path) => {
    if (!path.length) return { listing: listing([folder('a'), folder('b'), folder('c')]), cached: true };
    throw new SelectedDirectoryDiscoveryError('discoveryProviderError', new Error('private path'));
  };
  assert.equal((await h.run()).complete, false);
  assert.equal(diagnostics.filter(([operation, stage]) =>
    operation === 'folderOptimization' && stage === 'discoveryProviderError').length, 1);
  assert.equal(JSON.stringify(diagnostics).includes('private path'), false);
});

test('the estimate rises with each folder, never goes back and stays below 100', async () => {
  const h = harness({
    '': listing([folder('a'), folder('b')]),
    a: listing([folder('child')]), b: listing([]), 'a/child': listing([]),
  });
  const percents = [];
  await optimizeSelection('root', h.ports, signal(), undefined, (value) => percents.push(value));
  assert.deepEqual(percents, [33, 50, 83, 99]);
});

test('a folder that could not be written is read and indexed once more', async () => {
  for (const failures of [1, 2]) {
    const h = harness({ '': listing([folder('a'), folder('b')]), a: listing([]), b: listing([]) });
    let attempts = 0;
    const original = h.ports.index;
    h.ports.index = async (plan) => {
      const result = await original(plan);
      return plan.path.join('/') === 'a' && attempts++ < failures ? { ...result, indexed: false } : result;
    };
    assert.equal((await h.run()).complete, failures === 1);
    assert.equal(attempts, 2);
  }
});

// A share gives no file number, and iOS reports creation times in whole seconds.
test('network folders created in the same second are all organized', async () => {
  const same = 'folder:0:0:100:0';
  const h = harness({ '': listing([folder('a', same), folder('b', same)]), a: listing([folder('c', same)]),
    b: listing([]), 'a/c': listing([]) });
  const result = await h.run();
  assert.equal(result.complete, true);
  assert.deepEqual(h.events.filter(([kind]) => kind === 'index').map(([, path]) => path), ['', 'a', 'b', 'a/c']);
});

test('a network folder that leads back to itself stops at a fixed depth', async () => {
  const loop = listing([folder('again', 'folder:0:0:100:0')]);
  const h = harness({ '': loop }, {
    discover: async () => ({ listing: loop, cached: false }),
  });
  const result = await h.run();
  assert.equal(result.complete, false);
  assert.equal(h.events.filter(([kind]) => kind === 'index').length, 65);
});

test('a folder removed since its parent was saved does not fail the scan', async () => {
  for (const [names, complete] of [
    [new Set(['b']), true],
    [new Set(['a', 'b']), false],
    [null, false],
  ]) {
    const asked = [];
    const h = harness({ '': listing([folder('a'), folder('b')]), a: { status: 'incomplete' }, b: listing([]) }, {
      names: async (path) => { asked.push(path.join('/')); return names; },
    });
    assert.equal((await h.run()).complete, complete);
    assert.deepEqual(asked, ['']);
    assert.equal(h.events.some(([kind, path]) => kind === 'index' && path === 'b'), true);
  }
});

test('a parent that cannot be read again keeps the failure', async () => {
  const h = harness({ '': listing([folder('a')]), a: { status: 'incomplete' } }, { names: async () => { throw new Error('offline'); } });
  assert.equal((await h.run()).complete, false);
});
