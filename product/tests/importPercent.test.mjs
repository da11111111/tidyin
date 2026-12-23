import assert from 'node:assert/strict';
import test from 'node:test';
import { overallPercent } from '../src/importPercent.ts';

test('the progress of several files runs from 0 to 100 once', () => {
  assert.equal(overallPercent(0, 2, 0), 0);
  assert.equal(overallPercent(0, 2, 1), 50);
  assert.equal(overallPercent(1, 2, 0), 50);
  assert.equal(overallPercent(1, 2, 0.5), 75);
  assert.equal(overallPercent(1, 2, 1), 100);
  assert.equal(overallPercent(0, 1, 1.2), 100);
});
