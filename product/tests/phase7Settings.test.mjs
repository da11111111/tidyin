import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyBackup } from '../src/backupPolicy.ts';
import { validPin } from '../src/pinPolicy.ts';
import { formatBytes } from '../src/storageFormat.ts';
import { storagePreferences } from '../src/storageSettings.ts';

test('a passcode may use any characters and any length, but not be empty', () => {
  for (const passcode of ['1', '123456', 'a'.repeat(200), '１２３ abc!?']) assert.equal(validPin(passcode), true);
  assert.equal(validPin(''), false);
});

test('invalid stored cache preferences return safe defaults', () => {
  assert.deepEqual(storagePreferences('high'), { quality: 'high' });
  assert.deepEqual(storagePreferences('invalid'), { quality: 'balanced' });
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
