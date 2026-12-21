import assert from 'node:assert/strict';
import test from 'node:test';

import { retireAfterVerifiedExtraction } from '../src/archiveExtractionCompletion.ts';

test('never retires a source when extraction did not commit or was cancelled', async () => {
  const unexpected = () => assert.fail('source must remain');
  for (const outcome of ['cancelled', 'failed', 'missing', 'skipped', 'pending', 'unavailable']) {
    assert.equal(await retireAfterVerifiedExtraction(outcome, { aborted: false }, unexpected, unexpected), 'not_attempted');
  }
  assert.equal(await retireAfterVerifiedExtraction('committed', { aborted: true }, unexpected, unexpected), 'not_attempted');
});

test('retires the complete set of volumes only after the verified output is committed', async () => {
  const sources = ['trip.part1.rar', 'trip.part2.rar', 'trip.part3.rar'];
  const moved = [];
  let published = false;
  const extraction = async () => { published = true; return 'committed'; };
  const result = await retireAfterVerifiedExtraction(await extraction(), { aborted: false }, async () => {
    assert.equal(published, true);
    moved.push(...sources);
    return 'committed';
  }, () => assert.fail('unexpected error'));
  assert.equal(result, 'committed');
  assert.deepEqual(moved, sources);
});

test('reports partial or uncertain source moves without retrying or changing the extraction result', async () => {
  for (const status of ['partial', 'blocked', 'pending']) {
    let attempts = 0;
    assert.equal(await retireAfterVerifiedExtraction('committed', { aborted: false }, async () => {
      attempts++;
      return status;
    }, () => assert.fail('unexpected error')), status);
    assert.equal(attempts, 1);
  }
  const failure = new Error('provider outcome unknown');
  const errors = [];
  let attempts = 0;
  assert.equal(await retireAfterVerifiedExtraction('committed', { aborted: false }, async () => {
    attempts++;
    throw failure;
  }, (error) => errors.push(error)), 'pending');
  assert.equal(attempts, 1);
  assert.deepEqual(errors, [failure]);
});
