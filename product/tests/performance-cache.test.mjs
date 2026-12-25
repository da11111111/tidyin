import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { clearPartialDirectories, readPartialDirectory, rememberPartialDirectory } from '../src/partialDirectoryCache.ts';
import { clearPreviewCache, getPreviewCache, previewCacheGeneration, putPreviewCache, subscribePreviewCache } from '../src/previewCache.ts';

test('partial listings stay scoped, expire, and cannot be saved as complete', (t) => {
  clearPartialDirectories();
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const listing = { status: 'complete', rootId: 'r', label: 'Root', entries: [], partial: true };
  rememberPartialDirectory('r', ['folder'], listing);
  rememberPartialDirectory('other', ['folder'], listing);
  rememberPartialDirectory('r', ['complete'], { ...listing, partial: false });
  assert.equal(readPartialDirectory('r', ['folder']), listing);
  assert.equal(readPartialDirectory('other', ['folder']), undefined);
  assert.equal(readPartialDirectory('r', ['complete']), undefined);
  clearPartialDirectories('other');
  assert.equal(readPartialDirectory('r', ['folder']), listing);
  now += 30_000;
  assert.equal(readPartialDirectory('r', ['folder']), undefined);
  clearPartialDirectories();
});

test('preview cache invalidation rejects late results and bounds retained entries', () => {
  clearPreviewCache();
  const generation = previewCacheGeneration();
  let notified = 0;
  const unsubscribe = subscribePreviewCache(() => notified++);
  putPreviewCache('old', { uri: 'file://old' }, generation);
  assert.equal(getPreviewCache('old')?.uri, 'file://old');
  clearPreviewCache();
  assert.equal(notified, 1);
  putPreviewCache('late', { uri: 'file://late' }, generation);
  assert.equal(getPreviewCache('old'), undefined);
  assert.equal(getPreviewCache('late'), undefined);
  for (let i = 0; i < 513; i++) putPreviewCache(String(i), { uri: String(i) }, previewCacheGeneration());
  assert.equal(getPreviewCache('0'), undefined);
  assert.equal(getPreviewCache('512')?.uri, '512');
  unsubscribe();
  clearPreviewCache();
  assert.equal(notified, 1);
});

test('native thumbnail revision API remains optional for older installed builds', () => {
  const native = readFileSync(new URL('../modules/tidyin-files/ios/TidyinFilesModule.swift', import.meta.url), 'utf8');
  const bridge = readFileSync(new URL('../src/rootFiles.ts', import.meta.url), 'utf8');
  assert.match(native, /AsyncFunction\("thumbnail"\) \{ \(scope: String, path: String, identity: String, video: Bool, timeMs: Double, promise: Promise\)/);
  assert.match(native, /AsyncFunction\("thumbnailWithRevision"\)/);
  assert.match(bridge, /if \(rootFiles\?\.thumbnailWithRevision/);
  assert.match(bridge, /rootFiles\?\.thumbnail\?\.\(rootId, path, identity, video, timeMs\)/);
});
