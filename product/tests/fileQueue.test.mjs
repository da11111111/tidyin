import assert from 'node:assert/strict';
import test from 'node:test';
import { setPerformanceSink } from '../src/diagnostics.ts';
import { createFileQueue, fileQueue, waitForFileQueue } from '../src/fileQueue.ts';

const turn = () => new Promise((done) => setImmediate(done));

test('work runs in the order it was asked for, one at a time, and a failure stops nothing', async () => {
  const queue = createFileQueue();
  const log = [];
  let release;
  const first = queue.run('Delete', async () => { log.push('a'); await new Promise((done) => { release = done; }); log.push('a done'); return 1; });
  const second = queue.run('Move', async () => { log.push('b'); throw new Error('no'); });
  const third = queue.run('Rename', async () => { log.push('c'); return 3; });
  await turn();
  assert.deepEqual(log, ['a']);
  assert.deepEqual([queue.busy(), queue.waiting()], [true, true]);
  release();
  assert.equal(await first, 1);
  await assert.rejects(second, /no/);
  assert.equal(await third, 3);
  assert.deepEqual(log, ['a', 'a done', 'b', 'c']);
  assert.deepEqual([queue.busy(), queue.waiting()], [false, false]);
});

test('being idle includes what is added while waiting for it', async () => {
  const queue = createFileQueue();
  let ended = 0;
  void queue.run('Delete', async () => { await turn(); void queue.run('Purge', async () => { await turn(); ended++; }); ended++; });
  await queue.idle();
  assert.equal(ended, 2);
});

test('waits are measured without saying which file it was', async () => {
  const seen = [];
  setPerformanceSink((stage, ms, count) => seen.push([stage, count]));
  await createFileQueue().run('Delete', async () => {});
  setPerformanceSink(undefined);
  assert.deepEqual(seen, [['queuedDelete', 0], ['queueWaitDelete', -1], ['queueRunDelete', 0]]);
});

test('the managed folder changes only once the queue is empty, and the window is gone by then', async () => {
  const shown = [];
  await waitForFileQueue((waiting) => shown.push(waiting));
  assert.deepEqual(shown, []);
  let done = false;
  void fileQueue.run('Move', async () => { await turn(); done = true; });
  await waitForFileQueue((waiting) => shown.push([waiting, done]));
  assert.deepEqual(shown, [[true, false], [false, true]]);
});
