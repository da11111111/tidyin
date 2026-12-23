import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('every reason for not showing an ad is left in the diagnostic log', async () => {
  const native = await readFile(new URL('../modules/tidyin-files/ios/Monetization.swift', import.meta.url), 'utf8');
  for (const reason of ['notReady', 'paid', 'noUnit', 'shownToday', 'busy', 'inactive', 'noHost', 'hostBusy', 'notLoaded']) {
    assert.match(native, new RegExp(`return skip\\("${reason}"\\)`), reason);
  }
  assert.match(native, /note\("load", "loaded"\)/);
  assert.match(native, /note\("prepare", "consentNotAllowed"\)/);
  assert.match(native, /note\("present", "presented"\)/);
  assert.match(native, /DiagnosticStore\.shared\.append\("ads", stage, result, nil\)/);
});
