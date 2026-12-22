import assert from 'node:assert/strict';
import test from 'node:test';
import { openFolder, pickFolder } from '../src/selectFolder.ts';

function ports(ids, chosen = true) {
  const calls = [];
  return { calls, activeRoot: async () => { calls.push('root'); return ids.shift(); },
    select: async () => { calls.push('select'); return chosen; } };
}

test('choosing a folder reports the one left and the one chosen', async () => {
  const p = ports(['a', 'b']);
  assert.deepEqual(await pickFolder(p, () => p.calls.push('picked')), { previous: 'a', root: 'b' });
  assert.deepEqual(p.calls, ['root', 'select', 'picked', 'root']);
  const cancelled = ports(['a'], false);
  assert.equal(await pickFolder(cancelled), null);
  assert.deepEqual(cancelled.calls, ['root', 'select']);
});

test('saved contents are used when they can be, and marked when the folder was returned to', async () => {
  const saved = { reuse: async () => 'saved', organize: async () => assert.fail() };
  assert.deepEqual(await openFolder('a', 'a', saved), { root: 'saved', complete: true, returned: false });
  assert.deepEqual(await openFolder('b', 'a', saved), { root: 'saved', complete: true, returned: true });
  assert.deepEqual(await openFolder('a', 'b', { reuse: async () => null, organize: async (root) => ({ root, complete: false }) }),
    { root: 'b', complete: false, returned: false });
});
