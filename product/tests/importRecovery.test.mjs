import assert from 'node:assert/strict';
import test from 'node:test';
import { setDiagnosticSink } from '../src/diagnostics.ts';
import { publishImport } from '../src/importRecovery.ts';

const address = { staged: 'staged', destination: 'destination', fingerprint: 'verified' };
const absent = { state: 'absent' };
const present = { state: 'present', fingerprint: 'verified' };

test('inspection errors are recorded without publishing or exposing the error message', async () => {
  const seen = [];
  setDiagnosticSink((...args) => seen.push(args));
  let published = false;
  const ports = {
    inspect: async () => { throw new TypeError('/private/file'); },
    publish: async () => { published = true; },
    markPublishing: async () => true,
    commit: async () => true,
  };
  assert.equal(await publishImport(ports, address, true), 'pending');
  assert.equal(published, false);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].slice(0, 4), ['importRecovery', 'inspect', 'type', null]);
  assert.equal(seen[0][4].reason, 'invalid');
  assert.equal(seen[0][4].source, 'src/importRecovery');
  assert.ok(Number.isSafeInteger(seen[0][4].line));
  assert.doesNotMatch(JSON.stringify(seen), /private/);
});

test('a provider error after a successful rename is reconciled from evidence', async () => {
  const seen = [];
  setDiagnosticSink((...args) => seen.push(args));
  let moved = false;
  const ports = {
    inspect: async (path) => path === 'staged' ? moved ? absent : present : moved ? present : absent,
    publish: async () => { moved = true; throw new Error('private provider message'); },
    markPublishing: async () => true,
    commit: async () => true,
  };
  assert.equal(await publishImport(ports, address, true), 'committed');
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].slice(0, 4), ['importRecovery', 'publish', 'error', null]);
  assert.equal(seen[0][4].reason, 'unknown');
  assert.equal(seen[0][4].source, 'src/importRecovery');
  assert.ok(Number.isSafeInteger(seen[0][4].line));
  assert.doesNotMatch(JSON.stringify(seen), /private/);
  assert.equal(await publishImport({ ...ports, commit: async () => false }, address, false), 'pending');
});
