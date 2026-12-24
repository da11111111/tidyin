import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const configure = require('../app.config.js');
const workflow = readFileSync(new URL('../../.github/workflows/ios-build.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

function config(buildNumber) {
  const before = process.env.TIDYIN_BUILD_NUMBER;
  if (buildNumber === undefined) delete process.env.TIDYIN_BUILD_NUMBER;
  else process.env.TIDYIN_BUILD_NUMBER = buildNumber;
  try { return configure({ config: { ios: { bundleIdentifier: 'com.tidyin.app' } } }); } finally {
    if (before === undefined) delete process.env.TIDYIN_BUILD_NUMBER;
    else process.env.TIDYIN_BUILD_NUMBER = before;
  }
}

test('a build without a number keeps the default one', () => {
  assert.equal(Object.hasOwn(config(undefined).ios, 'buildNumber'), false);
});

test('a store build carries the number it is given, and refuses anything else', () => {
  assert.equal(config('42').ios.buildNumber, '42');
  for (const wrong of ['0', '1.2', 'abc', '']) assert.throws(() => config(wrong), /build number/);
});

test('the store upload runs only when asked, and the other build stays out of its way', () => {
  assert.match(workflow, /\n  app_store:\n    if: \$\{\{ inputs\.app_store \}\}\n/);
  assert.match(workflow, /\n  build:\n    if: \$\{\{ !inputs\.app_store \}\}\n/);
  assert.match(workflow, /\n      app_store:\n(.*\n)*?        default: false\n/);
});

// The repository is public while CI runs, and signing output names the account holder.
test('the upload job keeps the key and the signing output out of the log and the artifacts', () => {
  const job = workflow.slice(workflow.indexOf('\n  app_store:\n'));
  for (const secret of ['APP_STORE_CONNECT_KEY_ID', 'APP_STORE_CONNECT_ISSUER_ID', 'APP_STORE_CONNECT_PRIVATE_KEY', 'APPLE_TEAM_ID']) {
    assert.match(job, new RegExp(`${secret}: \\$\\{\\{ secrets\\.${secret} \\}\\}`));
  }
  assert.match(job, /-exportArchive[\s\S]*?> "\$log" 2>&1/);
  assert.doesNotMatch(job, /upload-artifact|tee |cat "\$key"|set -x/);
  assert.match(job, /trap 'rm -f "\$key"' EXIT/);
});
