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

// Ads are AdMob only (DEC-2026-12-24-ADMOB-ONLY): another ad library changes what the store disclosure has to say.
test('no other ad network is built into the app', () => {
  const active = (path, comment) => readFileSync(new URL(`../modules/tidyin-files/ios/${path}`, import.meta.url), 'utf8')
    .split('\n').filter((line) => !line.trim().startsWith(comment)).join('\n');
  assert.match(active('TidyinFiles.podspec', '#'), /dependency 'Google-Mobile-Ads-SDK'/);
  assert.doesNotMatch(active('TidyinFiles.podspec', '#'), /AppLovin|Unity|Mediation/);
  for (const file of ['AdMediationPrivacy.swift', 'Monetization.swift']) {
    assert.doesNotMatch(active(file, '//'), /AppLovin|UnityAds|ALPrivacy|AdMediationPrivacy/);
  }
  // CI requires every listed pod to be installed, so one that is no longer used must leave the list.
  const { cocoapods } = JSON.parse(readFileSync(new URL('../native-podspecs/sources.json', import.meta.url), 'utf8'));
  assert.deepEqual(cocoapods.map(({ name }) => name).filter((name) => /AppLovin|Unity|Mediation/.test(name)), []);
});

test('ad display days are recorded only on the SDK impression callback', () => {
  const source = readFileSync(new URL('../modules/tidyin-files/ios/Monetization.swift', import.meta.url), 'utf8');
  const callback = source.slice(source.indexOf('func adDidRecordImpression'), source.indexOf('func adDidDismissFullScreenContent'));
  assert.match(callback, /impressionDay\?\.record\(on: day\(\)\)/);
  assert.equal(source.split('impressionDay?.record(').length - 1, 1);
  assert.match(source, /impressionDay\?\.hasShown\(on: day\(\)\)/);
});
