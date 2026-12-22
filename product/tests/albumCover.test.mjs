import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseAutomaticCover, prepareFolderCover } from '../src/albumCover.ts';

const entry = (id, name, kind) => ({ id, name, kind });
const fallback = entry('fallback', 'a.jpg', 'photo');
const cover = entry('cover-image', 'Cover.JPG', 'photo');
const video = entry('movie', 'first.mov', 'video');
const directory = entry('child', 'subfolder', 'folder');

test('uses the first photo and never a video', () => {
  assert.equal(chooseAutomaticCover('root', () => [video, fallback, cover]), fallback);
  assert.equal(chooseAutomaticCover('root', () => [video]), undefined);
});

test('prepares the thumbnail of the first photo by name, or nothing', async () => {
  const listed = (name, kind) => ({ name, kind, stableIdentity: name, modifiedAt: 1, sizeBytes: 2 });
  const loaded = [];
  const load = async (...args) => { loaded.push(args); };
  await prepareFolderCover('r', ['a'], [listed('10.jpg', 'photo'), listed('1.mov', 'video'), listed('2.jpg', 'photo')], load);
  await prepareFolderCover('r', ['b'], [listed('1.mov', 'video')], load);
  assert.deepEqual(loaded, [['r', 'a/2.jpg', '2.jpg', false, 0, 1, 2]]);
});

test('uses descendants only when the local album has no candidate and terminates on cycles', () => {
  const root = entry('root', 'root', 'folder');
  const children = (id) => id === 'root' ? [directory] : id === 'child' ? [root, fallback] : [];
  assert.equal(chooseAutomaticCover('root', children), fallback);
  assert.equal(chooseAutomaticCover('root', (id) => id === 'root' ? [directory] : [root]), undefined);
});
