import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMove, executeMove, reconcileMove } from '../src/moveRecovery.ts';

const address = { source: 'a.jpg', destination: 'b.jpg', fingerprint: 'verified-id' };
const present = { state: 'present', fingerprint: 'verified-id' };
const absent = { state: 'absent' };
const unknown = { state: 'unknown' };

function fixture(entries, options = {}) {
  const evidence = new Map(Object.entries(entries));
  const calls = [];
  let state = options.state ?? 'planned';
  const ports = {
    inspect: async (path) => evidence.get(path) ?? absent,
    advance: async (from, to) => {
      if (state !== from) return false;
      calls.push(to);
      state = to;
      return true;
    },
    cancelUnchanged: async (from) => {
      if (state !== from) return false;
      calls.push('cancelled');
      state = 'cancelled';
      return true;
    },
    moveExclusive: async ({ source, destination }) => {
      assert.equal(state, 'running');
      calls.push('move');
      if (options.failBeforeMove) throw new Error('not moved');
      evidence.delete(source);
      evidence.set(destination, options.ambiguousAfterMove ? unknown : present);
      if (options.failAfterMove) throw new Error('provider did not acknowledge the move');
    },
    commitIndex: async () => {
      assert.equal(state, 'source_removed');
      calls.push('commit');
      state = 'committed';
      return true;
    },
  };
  return { ports, calls };
}

test('records intent before moving and verifies the actual destination before committing', async () => {
  const { ports, calls } = fixture({ 'a.jpg': present }, { failAfterMove: true });
  assert.equal(await executeMove(ports, address), 'committed');
  assert.deepEqual(calls, ['running', 'move', 'destination_verified', 'source_removed', 'commit']);
});

test('never moves into an occupied or unknown destination', async () => {
  for (const destination of [present, unknown]) {
    const { ports, calls } = fixture({ 'a.jpg': present, 'b.jpg': destination });
    assert.equal(await executeMove(ports, address), 'blocked');
    assert.deepEqual(calls, []);
  }
});

test('settles a confirmed move on restart without replaying the native operation', async () => {
  const { ports, calls } = fixture({ 'b.jpg': present }, { state: 'needs_recovery' });
  assert.equal(await reconcileMove(ports, address, 'needs_recovery'), 'committed');
  assert.deepEqual(calls, ['destination_verified', 'source_removed', 'commit']);
});

test('cancels a failed move when the original is verified unchanged and the destination absent', async () => {
  const { ports, calls } = fixture({ 'a.jpg': present }, { failBeforeMove: true });
  assert.equal(await executeMove(ports, address), 'blocked');
  assert.deepEqual(calls, ['running', 'move', 'cancelled']);
});

test('keeps the record pending when inspection is ambiguous', async () => {
  assert.equal(classifyMove(address.fingerprint, present, present), 'pending');
  assert.equal(classifyMove(address.fingerprint, absent, unknown), 'pending');
  const { ports, calls } = fixture({ 'a.jpg': present }, { ambiguousAfterMove: true });
  assert.equal(await executeMove(ports, address), 'pending');
  assert.deepEqual(calls, ['running', 'move', 'needs_recovery']);
});

test('settles a previous failed move only when the original is still verified', async () => {
  const { ports, calls } = fixture({ 'a.jpg': present }, { state: 'needs_recovery' });
  assert.equal(await reconcileMove(ports, address, 'needs_recovery'), 'blocked');
  assert.deepEqual(calls, ['cancelled']);
});

test('a file the SMB provider has renumbered is still recognised after the move', async () => {
  const { classifyMove } = await import('../src/moveRecovery.ts');
  const gone = { state: 'absent' };
  const at = (fingerprint) => ({ state: 'present', fingerprint });
  assert.equal(classifyMove('1:10:5:7:0:9:0', gone, at('1:22:5:7:0:9:0')), 'moved');
  assert.equal(classifyMove('1:10:5:7:0:9:0', at('1:22:5:7:0:9:0'), gone), 'unchanged');
  // A different size is a different file.
  assert.equal(classifyMove('1:10:5:7:0:9:0', gone, at('1:22:6:7:0:9:0')), 'pending');
});
