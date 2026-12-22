import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { clearPreviewCache, lastPreview, peekPreviewCache, previewCacheGeneration, putPreviewCache, refreshPreviewCache } from '../src/previewCache.ts';

test('a file change looks pictures up again while the shown ones stay on screen', () => {
  putPreviewCache('k', { uri: 'file:///thumbnail' }, previewCacheGeneration());
  const before = previewCacheGeneration();
  refreshPreviewCache();
  assert.equal(previewCacheGeneration(), before + 1);
  assert.equal(peekPreviewCache('k'), undefined);
  assert.deepEqual(lastPreview('k'), { uri: 'file:///thumbnail' });
  clearPreviewCache();
  assert.equal(lastPreview('k'), undefined);
});

test('moving and deleting files never blank the other pictures', async () => {
  const [files, snapshots] = await Promise.all(['../src/rootFiles.ts', '../src/directorySnapshot.ts']
    .map((path) => readFile(new URL(path, import.meta.url), 'utf8')));
  for (const name of ['purgeTrash', 'moveExclusive']) {
    const body = files.slice(files.indexOf(`export async function ${name}(`));
    assert.match(body.slice(0, body.indexOf('\n}')), /refreshPreviewCache\(\)/, name);
  }
  assert.doesNotMatch(snapshots, /clearPreviewCache/);
});
