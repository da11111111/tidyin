import assert from 'node:assert/strict';
import test from 'node:test';

import { findReusableDirectory } from '../src/selectedDirectoryReuse.ts';

const complete = { listing: { status: 'complete', rootId: 'root' }, indexed: true, recoveryPending: false, cached: true };

function ports(overrides = {}) {
  return { activeRoot: async () => 'root', validateRoot: async () => true,
    readRoot: async () => complete, completeSnapshots: async () => true, ...overrides };
}

test('reuses only a complete cached root for the same selected and active scope', async () => {
  const signal = new AbortController().signal;
  let reads = 0;
  const checks = ports({ readRoot: async () => { reads++; return complete; } });
  assert.equal(await findReusableDirectory(null, 'root', signal, checks), null);
  assert.equal(await findReusableDirectory('other', 'root', signal, checks), null);
  assert.equal(await findReusableDirectory('root', 'root', signal, { ...checks, activeRoot: async () => 'other' }), null);
  assert.equal(await findReusableDirectory('root', 'root', signal, { ...checks, validateRoot: async () => false }), null);
  assert.equal(reads, 0);
  assert.equal(await findReusableDirectory('root', 'root', signal, checks), complete);
  assert.equal(reads, 1);
});

test('partial, missing, recovering, changed or cancelled snapshots cannot bypass optimization', async () => {
  const signal = new AbortController().signal;
  for (const result of [
    { ...complete, listing: { status: 'needs_access' } },
    { ...complete, listing: { ...complete.listing, partial: true } },
    { ...complete, listing: { ...complete.listing, rootId: 'other' } },
    { ...complete, indexed: false }, { ...complete, recoveryPending: true }, { ...complete, cached: false },
  ]) {
    assert.equal(await findReusableDirectory('root', 'root', signal, ports({ readRoot: async () => result })), null);
  }
  assert.equal(await findReusableDirectory('root', 'root', signal, ports({ completeSnapshots: async () => false })), null);
  let active = 0;
  assert.equal(await findReusableDirectory('root', 'root', signal, ports({ activeRoot: async () => ++active === 1 ? 'root' : 'other' })), null);
  const controller = new AbortController();
  assert.equal(await findReusableDirectory('root', 'root', controller.signal, ports({
    completeSnapshots: async () => { controller.abort(); return true; },
  })), null);
});
