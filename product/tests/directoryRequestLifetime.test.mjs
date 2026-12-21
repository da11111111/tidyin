import assert from 'node:assert/strict';
import test from 'node:test';
import { createDirectoryRequestLifetime } from '../src/directoryRequestLifetime.ts';

test('cancelled and superseded directory results cannot publish or finish a newer request', async () => {
  const requests = createDirectoryRequestLifetime();
  const first = requests.begin();
  let resolveFirst;
  const delayed = new Promise((resolve) => { resolveFirst = resolve; });
  const published = [];
  const oldWork = delayed.then((value) => { if (requests.isCurrent(first.id)) published.push(value); });
  requests.cancel();
  assert.equal(first.signal.aborted, true);
  const second = requests.begin();
  resolveFirst('old listing');
  await oldWork;
  assert.deepEqual(published, []);
  assert.equal(requests.finish(first.id), false);
  assert.equal(second.signal.aborted, false);
  assert.equal(requests.isCurrent(second.id), true);
  const third = requests.begin();
  assert.equal(second.signal.aborted, true);
  assert.equal(requests.finish(second.id), false);
  assert.equal(requests.finish(third.id), true);
});
