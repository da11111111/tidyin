import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseAutomaticCover } from '../src/albumCover.ts';

const entry = (id, name, kind) => ({ id, name, kind });
const fallback = entry('fallback', 'a.jpg', 'photo');
const cover = entry('cover-image', 'Cover.JPG', 'photo');
const video = entry('movie', 'first.mov', 'video');
const directory = entry('child', 'subfolder', 'folder');

test('prefers a cover or folder image, then a photo, then a video', () => {
  assert.equal(chooseAutomaticCover('root', () => [video, fallback, cover]), cover);
  assert.equal(chooseAutomaticCover('root', () => [video, fallback]), fallback);
  assert.equal(chooseAutomaticCover('root', () => [video, directory]), video);
});

test('uses descendants only when the local album has no candidate and terminates on cycles', () => {
  const root = entry('root', 'root', 'folder');
  const children = (id) => id === 'root' ? [directory] : id === 'child' ? [root, fallback] : [];
  assert.equal(chooseAutomaticCover('root', children), fallback);
  assert.equal(chooseAutomaticCover('root', (id) => id === 'root' ? [directory] : [root]), undefined);
});
