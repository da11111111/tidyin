import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const config = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));

test('app privacy manifest declares reasons for its local API usage', () => {
  const manifest = config.expo.ios.privacyManifests;
  assert.equal(manifest.NSPrivacyTracking, false);
  const reasons = new Map(manifest.NSPrivacyAccessedAPITypes.map((entry) =>
    [entry.NSPrivacyAccessedAPIType, entry.NSPrivacyAccessedAPITypeReasons]));
  for (const [category, expected] of Object.entries({
    UserDefaults: ['CA92.1'],
    DiskSpace: ['85F4.1', 'E174.1'],
    FileTimestamp: ['C617.1', '3B52.1'],
    SystemBootTime: ['35F9.1'],
  })) {
    assert.deepEqual(reasons.get('NSPrivacyAccessedAPICategory' + category), expected);
  }
});
