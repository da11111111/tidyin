import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the consent SDK uses its Swift framework name', () => {
  const source = readFileSync(new URL('../modules/tidyin-files/ios/Monetization.swift', import.meta.url), 'utf8');
  const podspec = readFileSync(new URL('../modules/tidyin-files/ios/TidyinFiles.podspec', import.meta.url), 'utf8');
  assert.match(podspec, /dependency 'GoogleUserMessagingPlatform', '= 3\.1\.0'/);
  assert.match(source, /^import UserMessagingPlatform$/m);
  assert.doesNotMatch(source, /^import GoogleUserMessagingPlatform$/m);
});
