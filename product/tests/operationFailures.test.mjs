import assert from 'node:assert/strict';
import test from 'node:test';
import { canRetryImport, failureMessageKey } from '../src/operationFailures.ts';

test('operation failures provide actionable messages and only retry recoverable imports', () => {
  for (const [status, key] of [
    ['capacity', 'insufficientSpace'], ['access', 'accessDenied'], ['conflict', 'destinationConflict'],
    ['changed', 'sourceChanged'], ['invalid_input', 'invalidInput'], ['invalid_archive', 'invalidArchive'],
    ['unsupported', 'unsupportedEntry'], ['verification_failed', 'verificationFailed'],
    ['encrypted', 'encryptedArchive'], ['missing', 'missingVolumes'],
  ]) assert.equal(failureMessageKey(status), key);
  assert.equal(failureMessageKey('unavailable'), null);
  for (const status of ['capacity', 'access', 'changed', 'verification_failed', 'unavailable']) {
    assert.equal(canRetryImport(status), true);
  }
  for (const status of ['conflict', 'invalid_archive', 'unsupported', 'encrypted', 'pending', 'cancelled']) {
    assert.equal(canRetryImport(status), false);
  }
});
