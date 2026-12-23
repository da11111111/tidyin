import assert from 'node:assert/strict';
import test from 'node:test';
import { coverNewFolders } from '../src/newFolderCovers.ts';
import { peekPreviewCache, previewCacheGeneration, putPreviewCache, retryDirectoryPreviews } from '../src/previewCache.ts';

const folder = (name) => ({ name, kind: 'folder', stableIdentity: name });
const photo = (name) => ({ name, kind: 'photo', stableIdentity: name });
const complete = (entries) => ({ status: 'complete', rootId: 'r', partial: false, entries });

async function run(tree, { entries, known = [], signal = new AbortController().signal, failing } = {}) {
  const reads = [], errors = [];
  let ready = 0;
  await coverNewFolders({
    rootId: 'r', path: ['top'], entries, signal,
    saved: async (path) => known.includes(path.join('/')) ? complete(tree[path.join('/')] ?? []) : null,
    read: async (path) => {
      const address = path.join('/');
      if (address === failing) throw new Error('unreadable');
      reads.push(address);
      return complete(tree[address] ?? []);
    },
    ready: () => ready++, failed: (error) => errors.push(error.message),
  });
  return { reads, errors, ready };
}

test('only a folder without saved contents is read, and only until its cover is found', async () => {
  const result = await run({ 'top/new': [photo('a.jpg'), folder('deeper')] },
    { entries: [folder('old'), folder('new'), photo('b.jpg')], known: ['top/old'] });
  assert.deepEqual(result, { reads: ['top/new'], errors: [], ready: 1 });
});

test('a folder of folders is read downwards until a picture appears', async () => {
  const result = await run({ 'top/new': [folder('one')], 'top/new/one': [photo('a.jpg')] }, { entries: [folder('new')] });
  assert.deepEqual(result.reads, ['top/new', 'top/new/one']);
});

test('a large tree stops after a bounded number of reads', async () => {
  const tree = { 'top/new': Array.from({ length: 50 }, (_, i) => folder(`f${i}`)) };
  assert.equal((await run(tree, { entries: [folder('new')] })).reads.length, 20);
});

test('an unreadable folder does not stop the others, and a cancelled run reads nothing', async () => {
  const entries = [folder('bad'), folder('good')];
  const result = await run({ 'top/good': [photo('a.jpg')] }, { entries, failing: 'top/bad' });
  assert.deepEqual([result.reads, result.errors], [['top/good'], ['unreadable']]);
  const cancelled = new AbortController();
  cancelled.abort();
  assert.deepEqual((await run({}, { entries, signal: cancelled.signal })).reads, []);
});

test('retrying covers keeps the pictures already found', () => {
  const before = previewCacheGeneration();
  putPreviewCache('k', { uri: 'x' }, before);
  retryDirectoryPreviews();
  assert.equal(previewCacheGeneration(), before + 1);
  assert.deepEqual(peekPreviewCache('k'), { uri: 'x' });
});
