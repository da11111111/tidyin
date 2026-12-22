import assert from 'node:assert/strict';
import test from 'node:test';
import { publishImport } from '../src/importRecovery.ts';

const address = { staged: 'staged', destination: 'destination', fingerprint: 'verified' };
const absent = { state: 'absent' };
const there = { state: 'present', fingerprint: 'verified' };
function ports(afterPublish) {
  const waits = [];
  let published = false;
  let looks = 0;
  return { waits, ports: {
    inspect: async (path) => !published ? (path === 'staged' ? there : absent)
      : path === 'staged' ? absent : afterPublish(looks++),
    markPublishing: async () => true,
    publish: async () => { published = true; },
    commit: async () => true,
    wait: async (ms) => { waits.push(ms); },
  } };
}

test('a file the share cannot read right after it is placed is looked at again', async () => {
  const { waits, ports: p } = ports((look) => look < 2 ? { state: 'unknown' } : there);
  assert.equal(await publishImport(p, address, true), 'committed');
  assert.deepEqual(waits, [500, 1000]);
});

test('a file that never reads back stays unfinished after a few tries', async () => {
  const { waits, ports: p } = ports(() => ({ state: 'unknown' }));
  assert.equal(await publishImport(p, address, true), 'pending');
  assert.deepEqual(waits, [500, 1000, 2000]);
});

test('reconciling after a restart does not wait', async () => {
  const { waits, ports: p } = ports(() => there);
  assert.equal(await publishImport(p, address, false), 'pending');
  assert.deepEqual(waits, []);
});
