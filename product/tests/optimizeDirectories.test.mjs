import assert from 'node:assert/strict';
import test from 'node:test';
import { optimizeDescendants, optimizeSelection } from '../src/optimizeDirectories.ts';

const folder = (name, stableIdentity = name) => ({ name, stableIdentity, kind: 'folder' });
const listing = (entries) => ({ status: 'complete', rootId: 'root', label: 'root', entries });

test('selection indexes root then descendants with the selected root identity', async () => {
  const calls = [];
  const result = await optimizeSelection(async (path, rootId) => {
    calls.push([path.join('/'), rootId]);
    return { listing: listing(path.length ? [] : [folder('child')]), indexed: true, recoveryPending: false };
  }, new AbortController().signal, () => {});
  assert.equal(result.complete, true);
  assert.deepEqual(calls, [['', undefined], ['child', 'root']]);
});

test('a partial or unindexed root never starts descendant indexing', async () => {
  for (const root of [
    { listing: { ...listing([folder('child')]), partial: true }, indexed: false, recoveryPending: false },
    { listing: listing([folder('child')]), indexed: false, recoveryPending: true },
    { listing: { status: 'needs_access' }, indexed: false, recoveryPending: false },
  ]) {
    let calls = 0;
    const result = await optimizeSelection(async () => { calls++; return root; }, new AbortController().signal, () => {});
    assert.equal(calls, 1);
    assert.equal(result.complete, false);
  }
});

test('indexes descendants once in parent-first order', async () => {
  const calls = [];
  const progress = [];
  const result = await optimizeDescendants(listing([folder('a'), folder('b')]), async (path) => {
    calls.push(path.join('/'));
    const entries = path.join('/') === 'a' ? [folder('child'), folder('alias', 'b')] : [];
    return { listing: listing(entries), indexed: true, recoveryPending: false };
  }, new AbortController().signal, (count) => progress.push(count));
  assert.equal(result, true);
  assert.deepEqual(calls, ['a', 'b', 'a/child']);
  assert.deepEqual(progress, [1, 2, 3]);
});

test('partial and inaccessible folders remain incomplete; cancellation stops traversal', async () => {
  const controller = new AbortController();
  const result = await optimizeDescendants(listing([folder('a'), folder('b')]), async (path) => ({
    listing: path[0] === 'a' ? { ...listing([folder('child')]), partial: true } : { status: 'needs_access' },
    indexed: false, recoveryPending: false,
  }), controller.signal, () => {});
  assert.equal(result, false);
  await assert.rejects(optimizeDescendants(listing([folder('a'), folder('b')]), async () => {
    controller.abort();
    return { listing: listing([]), indexed: true, recoveryPending: false };
  }, controller.signal, () => {}));
});
