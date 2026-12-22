import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('the once-a-day limit can be reset only while test ads are in use', async () => {
  const [native, day, module, settings] = await Promise.all([
    read('../modules/tidyin-files/ios/Monetization.swift'), read('../modules/tidyin-files/ios/AdImpressionDay.swift'),
    read('../modules/tidyin-files/ios/TidyinFilesModule.swift'), read('../app/settings.tsx')]);
  assert.match(native, /private var testing: Bool \{ unit == sampleUnit \}/);
  assert.match(native, /func resetAdDay\(\) -> Bool \{\s+guard testing else \{ return false \}\s+impressionDay\?\.reset\(\)/);
  assert.match(native, /"adsTest": testing/);
  assert.match(day, /mutating func reset\(\) \{\s+lastDay = nil\s+defaults\.removeObject\(forKey: Self\.key\)/);
  assert.match(module, /AsyncFunction\("resetAdDay"\)/);
  assert.match(settings, /\{monetization\.state\.adsTest && <SettingsRow symbol="arrow\.counterclockwise" title=\{text\.resetTestAd\}/);
});
