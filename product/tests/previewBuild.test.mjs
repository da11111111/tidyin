import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const configure = require('../app.config.js');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

function infoPlist(preview) {
  const before = process.env.TIDYIN_PREVIEW_BUILD;
  if (preview === undefined) delete process.env.TIDYIN_PREVIEW_BUILD;
  else process.env.TIDYIN_PREVIEW_BUILD = preview;
  try { return configure({ config: {} }).ios.infoPlist; } finally {
    if (before === undefined) delete process.env.TIDYIN_PREVIEW_BUILD;
    else process.env.TIDYIN_PREVIEW_BUILD = before;
  }
}

test('only the preview build is marked to fill itself with samples', () => {
  assert.equal(Object.hasOwn(infoPlist(undefined), 'TidyinPreviewFixture'), false);
  assert.equal(infoPlist('1').TidyinPreviewFixture, true);
});

// A real phone must never read the mark.
test('the mark is read only by simulator code', () => {
  const swift = read('../modules/tidyin-files/ios/FolderBookmark.swift');
  const outside = swift.replace(/^#if targetEnvironment\(simulator\)\n[\s\S]*?^#endif$/gm, '');
  assert.match(swift, /TidyinPreviewFixture/);
  assert.doesNotMatch(outside, /TidyinPreviewFixture|writePreviewPhotos/);
});

test('the preview workflow builds a bundled simulator app with ads off', () => {
  const yaml = read('../../codemagic.yaml');
  const workflow = yaml.slice(yaml.indexOf('\n  tidyin-preview:\n'));
  assert.match(workflow, /TIDYIN_PREVIEW_BUILD: "1"/);
  assert.match(workflow, /TIDYIN_ADS_APPROVED: "0"\n\s+TIDYIN_ADS_TEST: "0"/);
  assert.match(workflow, /-configuration Release -sdk iphonesimulator/);
  assert.match(workflow, /Release-iphonesimulator\/tidyin\.app\n/);
});
