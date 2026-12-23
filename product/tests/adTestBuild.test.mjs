import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the development IPA shows only test ads, and release builds never use them', async () => {
  const [build, native] = await Promise.all([
    readFile(new URL('../../codemagic.yaml', import.meta.url), 'utf8'),
    readFile(new URL('../modules/tidyin-files/ios/Monetization.swift', import.meta.url), 'utf8'),
  ]);
  assert.match(build, /TIDYIN_ADS_APPROVED: "0"/);
  assert.match(build, /TIDYIN_ADS_TEST: "1"/);
  assert.match(build, /-configuration Debug/);
  assert.match(native, /#if DEBUG \|\| targetEnvironment\(simulator\)\s+if info\["TidyinAdsTest"\] as\? Bool == true \{ return sampleUnit \}\s+#endif/);
});
