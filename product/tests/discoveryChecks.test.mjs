// Organizing checks a folder is still the same one before and after reading it. On a share every
// check is a request, so there are exactly two, and either of them still stops a replaced folder.
import assert from 'node:assert/strict';
import test from 'node:test';
import { optimizeSelection } from '../src/optimizeDirectories.ts';
import { createSelectedDirectoryDiscovery } from '../src/selectedDirectoryDiscovery.ts';
import { setDiagnosticSink } from '../src/diagnostics.ts';

setDiagnosticSink(() => {});
const listing = (entries) => ({ status: 'complete', rootId: 'root', label: 'R', entries });

async function organize(valid) {
  const indexed = [];
  let checks = 0;
  const signal = new AbortController().signal;
  const discovery = createSelectedDirectoryDiscovery({
    active: async () => true, signal,
    validateIdentity: async (path) => !path.length || valid(++checks),
    snapshot: async () => null, revision: async () => 'r',
    read: async (path) => listing(path.length ? [] : [{ name: 'a', kind: 'folder', stableIdentity: 'folder:1:2:1:1' }]),
  });
  const result = await optimizeSelection('root', {
    active: async () => true, discover: discovery.discover, validate: discovery.validate,
    index: async (plan) => { indexed.push(plan.path.join('/')); return { listing: plan.listing, indexed: true, recoveryPending: false }; },
  }, signal);
  return { checks, indexed, complete: result.complete };
}

test('a folder is checked before and after it is read, and no more', async () => {
  assert.deepEqual(await organize(() => true), { checks: 2, indexed: ['', 'a'], complete: true });
});

test('a folder replaced before or during its reading is not saved', async () => {
  for (const bad of [1, 2]) {
    const result = await organize((check) => check !== bad);
    assert.deepEqual([result.indexed, result.complete], [[''], false], 'check ' + bad);
  }
});
