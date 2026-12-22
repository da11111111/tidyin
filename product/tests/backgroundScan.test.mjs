import assert from 'node:assert/strict';
import test from 'node:test';
import { createBackgroundScan } from '../src/backgroundScan.ts';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('hands off the top level and ignores the foreground signal afterwards', async () => {
  const scan = createBackgroundScan(() => {});
  const rest = deferred();
  const screen = new AbortController();
  let signal;
  const result = await scan.start((inner, ready) => { signal = inner; ready('top'); return rest.promise; }, screen.signal);
  assert.deepEqual(result, { root: 'top', complete: true });
  assert.equal(scan.state(), 'running');
  screen.abort();
  assert.equal(signal.aborted, false);
  rest.resolve({ root: 'top', complete: false });
  await tick();
  assert.equal(scan.state(), 'partial');
  scan.acknowledge();
  assert.equal(scan.state(), 'idle');
});

test('cancelling before the hand-off stops the scan and reports to the caller', async () => {
  const scan = createBackgroundScan(() => {});
  const screen = new AbortController();
  const pending = scan.start((signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('cancelled')));
  }), screen.signal);
  screen.abort();
  await assert.rejects(pending, /cancelled/);
  assert.equal(scan.state(), 'idle');
  assert.equal(scan.running(), false);
});

test('a newer scan replaces the old one without showing its outcome', async () => {
  const errors = [];
  const scan = createBackgroundScan((error) => errors.push(error));
  const old = deferred();
  let oldSignal;
  await scan.start((signal, ready) => { oldSignal = signal; ready(1); return old.promise; });
  const next = deferred();
  await scan.start((_signal, ready) => { ready(2); return next.promise; });
  assert.equal(oldSignal.aborted, true);
  old.reject(new Error('cancelled'));
  await tick();
  assert.equal(scan.state(), 'running');
  assert.equal(errors.length, 0);
  next.resolve({ root: 2, complete: true });
  await tick();
  assert.equal(scan.state(), 'done');
  scan.cancel();
  assert.equal(scan.state(), 'idle');
});

test('the completion mark disappears after two seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const scan = createBackgroundScan(() => {});
  await scan.start(async (_signal, ready) => { ready(1); return { root: 1, complete: true }; });
  await tick();
  t.mock.timers.tick(1999);
  assert.equal(scan.state(), 'done');
  t.mock.timers.tick(1);
  assert.equal(scan.state(), 'idle');
});
