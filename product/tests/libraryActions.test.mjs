import assert from 'node:assert/strict';
import test from 'node:test';

import { buildMoveTargets } from '../src/moveSelection.ts';
import { searchLibrary } from '../src/searchLibrary.ts';

const selected = (path, name, rootId = 'local') => ({ rootId, path, name, expectedIdentity: name });

test('builds a multi-item plan and rejects ambiguous destinations, other roots, and self moves', () => {
  const selection = [selected([], 'a'), selected([], 'b')];
  assert.deepEqual(buildMoveTargets(selection, ['out']).map(({ source, destination }) => [source, destination]),
    [['a', 'out/a'], ['b', 'out/b']]);
  assert.equal(buildMoveTargets(selection, ['a']), null);
  assert.equal(buildMoveTargets([selected([], 'parent'), selected(['parent'], 'child')], ['out']), null);
  assert.equal(buildMoveTargets([selected([], 'a'), selected(['other'], 'a')], ['out']), null);
  assert.equal(buildMoveTargets([selected([], 'a'), selected([], 'b', 'other')], ['out']), null);
  assert.equal(buildMoveTargets([selected([], 'a')], ['out'], '../b'), null);
});

const entry = (name, kind, stableIdentity = null) => ({ name, kind, stableIdentity });
const listing = (entries, rootId = 'local') => ({ status: 'complete', label: 'Root', entries, rootId });

test('searches descendants and preserves verified results when a folder is inaccessible', async () => {
  const expected = entry('Ｆｏｔｏ.jpg', 'photo');
  const visited = [];
  const search = await searchLibrary(async (path) => {
    visited.push(path.join('/'));
    if (!path.length) return listing([entry('available', 'folder', 'a'), entry('offline', 'folder', 'b')]);
    if (path[0] === 'available') return listing([expected, entry('repeat', 'folder', 'a')]);
    return { status: 'needs_access' };
  }, 'local', 'foto', new AbortController().signal);
  assert.deepEqual(visited, ['', 'offline', 'available']);
  assert.deepEqual(search, { matches: [{ ...expected, parentPath: ['available'] }], partial: true });
});

test('search keeps display-only folder names separate from provider paths', async () => {
  const folder = { ...entry('provider-testsmb', 'folder', 'folder'), displayName: 'testsmb' };
  const photo = entry('photo.jpg', 'photo');
  const result = await searchLibrary(async (path) => {
    if (!path.length) return listing([folder]);
    assert.deepEqual(path, ['provider-testsmb']);
    return listing([photo]);
  }, 'local', 'photo', new AbortController().signal);
  assert.deepEqual(result.matches, [{ ...photo, parentPath: ['provider-testsmb'], parentDisplayPath: ['testsmb'] }]);
});

test('Japanese and English folder display names never replace provider paths', async () => {
  for (const displayName of ['新しいフォルダー(3)', 'testsmb']) {
    const folder = { ...entry('provider-' + displayName, 'folder', 'folder'), displayName };
    const photo = entry('photo.jpg', 'photo');
    const result = await searchLibrary(async (path) => {
      if (!path.length) return listing([folder]);
      assert.deepEqual(path, [folder.name]);
      return listing([photo]);
    }, 'local', 'photo', new AbortController().signal);
    assert.deepEqual(result.matches, [{ ...photo, parentPath: [folder.name], parentDisplayPath: [displayName] }]);
  }
});

test('discards results if the root changes during the scan and exits on cancellation', async () => {
  const result = await searchLibrary(async (path) => path.length
    ? listing([], 'new') : listing([entry('match.jpg', 'photo'), entry('folder', 'folder')]),
  'local', 'match', new AbortController().signal);
  assert.deepEqual(result, { matches: [], partial: true });
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await searchLibrary(() => {
    assert.fail('cancelled search must not open a folder');
  }, 'local', 'match', controller.signal), { matches: [], partial: true });
});
