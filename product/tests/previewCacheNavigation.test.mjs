import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileCoverVisit } from '../src/coverNavigation.ts';
import { readFreshDirectory } from '../src/directorySnapshot.ts';
import { clearPreviewCache, invalidateDirectoryPreviews, lastPreview, peekPreviewCache, previewCacheEpoch, previewCacheGeneration, putPreviewCache } from '../src/previewCache.ts';

test('a partial child refresh preserves unrelated previews and navigation epoch', async () => {
  clearPreviewCache();
  const epoch = previewCacheEpoch();
  const photo = JSON.stringify(['root', 'other/photo.jpg', 'photo']);
  putPreviewCache(photo, { uri: 'file:///thumbnail' }, previewCacheGeneration());
  const queries = [];
  const db = { runAsync: async (...args) => { queries.push(args); } };
  await readFreshDirectory(db, 'root', ['album'], async () => ({
    status: 'complete', rootId: 'root', label: 'album', entries: [], partial: true,
  }));
  assert.equal(previewCacheEpoch(), epoch);
  assert.ok(peekPreviewCache(photo));
  assert.equal(queries.length, 1);
  clearPreviewCache();
});

test('indexing a directory preserves unrelated thumbnail previews', () => {
  clearPreviewCache();
  const generation = previewCacheGeneration();
  const folder = JSON.stringify(['root', 'album', 'folder']);
  const photo = JSON.stringify(['root', 'album/photo.jpg', 'photo']);
  const other = JSON.stringify(['other-root', 'album', 'folder']);
  for (const key of [folder, photo, other]) putPreviewCache(key, { uri: 'file:///thumbnail' }, generation);
  invalidateDirectoryPreviews('root', ['album', 'child']);
  assert.equal(peekPreviewCache(folder), undefined);
  assert.ok(peekPreviewCache(photo));
  assert.ok(peekPreviewCache(other));
  putPreviewCache(folder, { uri: 'file:///stale' }, generation);
  assert.equal(peekPreviewCache(folder), undefined);
  clearPreviewCache();
});

test('a cover repair preserves the displayed parent and discards the replaced subtree', () => {
  const parent = { indexed: true, listing: { status: 'complete', rootId: 'root', entries: [
    { name: 'album', kind: 'folder', stableIdentity: 'old' },
    { name: 'photo.jpg', kind: 'photo', stableIdentity: 'photo' },
  ] } };
  const replacements = [{ name: 'album', path: 'album', identity: 'new' }];
  const visited = reconcileCoverVisit(parent, 'root', [], replacements);
  assert.equal(visited.indexed, false);
  assert.equal(visited.listing.entries[0].stableIdentity, 'new');
  assert.equal(visited.listing.entries[1], parent.listing.entries[1]);
  assert.equal(reconcileCoverVisit(parent, 'root', ['album'], replacements), undefined);
  assert.equal(reconcileCoverVisit(parent, 'other', [], replacements), parent);
});

test('an invalidated cover keeps its last picture until the cache itself is cleared', () => {
  const cover = JSON.stringify(['r', 'albums', 'folder', 'id', 0]);
  putPreviewCache(cover, { uri: 'file:///cover' }, previewCacheGeneration());
  invalidateDirectoryPreviews('r', ['albums']);
  assert.equal(peekPreviewCache(cover), undefined);
  assert.deepEqual(lastPreview(cover), { uri: 'file:///cover' });
  clearPreviewCache();
  assert.equal(lastPreview(cover), undefined);
});
