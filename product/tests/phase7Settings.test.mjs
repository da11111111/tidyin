import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyBackup } from '../src/backupPolicy.ts';
import { validPin } from '../src/pinPolicy.ts';
import { formatBytes } from '../src/storageFormat.ts';
import { storagePreferences } from '../src/storageSettings.ts';

test('PIN validation accepts only the provisional numeric range', () => {
  assert.equal(validPin('123456'), true);
  assert.equal(validPin('123456789012'), true);
  for (const pin of ['', '12345', '1234567890123', '１２３４５６', '12345a']) {
    assert.equal(validPin(pin), false);
  }
});

test('invalid stored cache preferences return safe defaults', () => {
  assert.deepEqual(storagePreferences(250, 'high'), { limit: 250, quality: 'high' });
  assert.deepEqual(storagePreferences(-1, 'invalid'), { limit: 500, quality: 'balanced' });
  assert.equal(formatBytes(1_500_000, 'en'), '1.5 MB');
  assert.throws(() => formatBytes(-1, 'en'), RangeError);
});

test('backup checks distinguish corruption, exclusion and unknown eligibility', () => {
  assert.equal(classifyBackup(['ok'], 0, 'eligible'), 'passed');
  assert.equal(classifyBackup(['ok'], 0, 'excluded'), 'policyExcluded');
  assert.equal(classifyBackup(['ok'], 0, 'unknown'), 'policyUnknown');
  assert.equal(classifyBackup(['corrupt'], 0, 'eligible'), 'inconsistent');
  assert.equal(classifyBackup(['ok'], 1, 'eligible'), 'inconsistent');
  assert.equal(classifyBackup([], 0, 'eligible'), 'inconsistent');
});
