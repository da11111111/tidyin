import assert from 'node:assert/strict';
import test from 'node:test';
import { descendantMedia } from '../src/descendantMedia.ts';

const item = (name, kind) => ({ name, kind, stableIdentity: null });
const order = { field: 'name', descending: false, foldersFirst: false };
const scope = { rootId: 'selected', path: ['city'] };

test('expands each folder in place and keeps same-named media distinct', async () => {
  const directories = new Map([
    ['city', [item('d.jpg', 'photo'), item('b', 'folder'), item('a.jpg', 'photo')]],
    ['city/b', [item('same.jpg', 'photo'), item('inner', 'folder'), item('a.zip', 'archive')]],
    ['city/b/inner', [item('same.jpg', 'photo')]],
  ]);
  const result = [];
  for await (const batch of descendantMedia(async (path) => ({
    status: 'complete', rootId: 'selected', label: 'root', entries: directories.get(path.join('/')),
  }), scope, order, new AbortController().signal)) {
    result.push(...batch.entries.map((entry) => [...entry.parentPath, entry.name].join('/')));
  }
  assert.deepEqual(result, ['city/a.jpg', 'city/b/inner/same.jpg', 'city/b/same.jpg', 'city/d.jpg']);
});

test('does not traverse the root and avoids results after cancellation', async () => {
  const fail = () => assert.fail('no directory should be opened');
  const cancel = new AbortController();
  cancel.abort();
  const values = [];
  for await (const batch of descendantMedia(fail, { ...scope, path: [] }, order, new AbortController().signal)) values.push(batch);
  for await (const batch of descendantMedia(fail, scope, order, cancel.signal)) values.push(batch);
  assert.deepEqual(values, []);
});

test('descendants preserve physical paths while showing folder display names', async () => {
  const result = [];
  for await (const batch of descendantMedia(async (path) => ({
    status: 'complete', rootId: 'selected', label: 'root', entries: path.length === 1
      ? [{ ...item('provider-testsmb', 'folder'), displayName: 'testsmb' }] : [item('photo.jpg', 'photo')],
  }), scope, order, new AbortController().signal)) result.push(...batch.entries);
  assert.deepEqual(result, [{ ...item('photo.jpg', 'photo'), parentPath: ['city', 'provider-testsmb'],
    parentDisplayPath: ['city', 'testsmb'] }]);
});
