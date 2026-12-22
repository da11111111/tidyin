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

test('native media failures record diagnostics before returning unavailable', () => {
  const module = readFileSync(new URL('../modules/tidyin-files/ios/TidyinFilesModule.swift', import.meta.url), 'utf8');
  const playback = readFileSync(new URL('../modules/tidyin-files/ios/MediaPager.swift', import.meta.url), 'utf8');
  assert.match(module, /catch\s*\{\s*tidyinDiagnostic\(operation, "access", error\); return nil/);
  for (const operation of ['openMedia', 'thumbnail', 'coverImage']) {
    assert.match(module, new RegExp('mediaLease\\([^\\n]+operation: "' + operation + '"'));
  }
  assert.match(playback, /tidyinDiagnostic\("playback", "isPlayable", error\)/);
  assert.match(playback, /tidyinDiagnostic\("playback", "duration", error\)/);
});

test('photos and videos page through one viewer without reopening it', () => {
  const pager = readFileSync(new URL('../modules/tidyin-files/ios/MediaPager.swift', import.meta.url), 'utf8');
  const presentation = readFileSync(new URL('../modules/tidyin-files/ios/MediaPresentation.swift', import.meta.url), 'utf8');
  const open = readFileSync(new URL('../src/openLibraryMedia.ts', import.meta.url), 'utf8');
  assert.match(pager, /isPagingEnabled = true/);
  assert.match(pager, /favoriteTitle/);
  assert.match(pager, /coverTitle/);
  assert.match(presentation, /MediaPagerController\(items: items/);
  assert.equal(presentation.match(/host\.present\(/g).length, 1);
  assert.doesNotMatch(presentation + pager, /finish\(action: "(next|previous|advance)"\)/);
  assert.match(open, /mediaItems: JSON\.stringify/);
});

test('mediation privacy settings are applied before SDK initialization', () => {
  const privacy = readFileSync(new URL('../modules/tidyin-files/ios/AdMediationPrivacy.swift', import.meta.url), 'utf8');
  const monetization = readFileSync(new URL('../modules/tidyin-files/ios/Monetization.swift', import.meta.url), 'utf8');
  for (const call of ['ALPrivacySettings.setHasUserConsent(false)', 'ALPrivacySettings.setDoNotSell(true)',
    'UnityAds.setUserConsent(false)', 'UnityAds.setUserOptOut(true)', 'UnityAds.setNonBehavioral(true)']) {
    assert.ok(privacy.includes(call));
  }
  const configured = monetization.indexOf('AdMediationPrivacy.configure()');
  const started = monetization.indexOf('MobileAds.shared.start()');
  assert.ok(configured >= 0 && started > configured);
});

test('ad display days are recorded only on the SDK impression callback', () => {
  const source = readFileSync(new URL('../modules/tidyin-files/ios/Monetization.swift', import.meta.url), 'utf8');
  const callback = source.slice(source.indexOf('func adDidRecordImpression'), source.indexOf('func adDidDismissFullScreenContent'));
  assert.match(callback, /impressionDay\?\.record\(on: day\(\)\)/);
  assert.equal(source.split('impressionDay?.record(').length - 1, 1);
  assert.match(source, /impressionDay\?\.hasShown\(on: day\(\)\)/);
});
