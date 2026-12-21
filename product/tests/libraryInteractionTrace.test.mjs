import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createLibraryInteractionTrace, sanitizeLibraryTrace } from '../src/libraryInteractionTraceCore.ts';

const require = createRequire(import.meta.url);
const { validInteractionBatch } = require('../scripts/library-interaction-receiver.cjs');

test('only fixed event names and numeric or boolean fields can leave the app', () => {
  assert.equal(sanitizeLibraryTrace('unknown', { index: 2 }), null);
  assert.deepEqual(sanitizeLibraryTrace('pressIn', { index: 2, x: 1.234, active: true, path: '/private', value: Infinity, cached: 'name' }),
    { index: 2, x: 1.23, active: true });
  const valid = { time: 10, elapsed: 2, session: 5, sequence: 1, event: 'pressIn', index: 2 };
  assert.equal(validInteractionBatch(JSON.stringify(valid)), true);
  assert.equal(validInteractionBatch(JSON.stringify({ ...valid, path: '/private' })), false);
  assert.equal(validInteractionBatch(JSON.stringify({ ...valid, index: 'filename' })), false);
  assert.equal(validInteractionBatch(JSON.stringify({ ...valid, event: 'unknown' })), false);
});

test('batches preserve event order and retry a failed delivery', async () => {
  let time = 100;
  const jobs = [];
  const sent = [];
  const trace = createLibraryInteractionTrace({ now: () => time, session: 42,
    schedule: (callback) => jobs.push(callback),
    send: async (records) => { sent.push(records); return sent.length > 1; },
  });
  trace.record('pressIn', { index: 3 });
  time = 105;
  trace.record('pressOut', { index: 3 });
  jobs.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  jobs.shift()();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent[1], sent[0]);
  assert.deepEqual(sent[1].map(({ sequence, elapsed, event }) => [sequence, elapsed, event]),
    [[1, 0, 'pressIn'], [2, 5, 'pressOut']]);
  assert.equal(trace.recent().length, 2);
  assert.equal(validInteractionBatch(sent[1].map((record) => JSON.stringify(record)).join('\n')), true);
});
