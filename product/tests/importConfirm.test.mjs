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

// dev:ino:size:birth:birthNs:modified:modifiedNs
const written = { staged: 'a.partial', destination: 'a.zip', fingerprint: '0:0:100:10:5:9:7' };
function share(afterRename, publish = async () => {}) {
  let renamed = false;
  return {
    wait: async () => {}, markPublishing: async () => true, commit: async () => true,
    publish: async () => { renamed = true; await publish(); },
    inspect: async (path) => (path === written.staged) === !renamed
      ? { state: 'present', fingerprint: renamed ? afterRename : written.fingerprint }
      : { state: 'absent' },
  };
}

test('a file this app just renamed is confirmed although the share reports new times', async () => {
  assert.equal(await publishImport(share('0:0:100:11:0:11:0'), written, true), 'committed');
});

test('another size, a failed rename or a restart is still not taken as done', async () => {
  assert.equal(await publishImport(share('0:0:99:11:0:11:0'), written, true), 'pending');
  assert.equal(await publishImport(share('0:0:100:11:0:11:0', async () => { throw new Error('x'); }), written, true), 'pending');
  const after = share('0:0:100:11:0:11:0');
  await after.publish();
  assert.equal(await publishImport(after, written, false), 'pending');
});
