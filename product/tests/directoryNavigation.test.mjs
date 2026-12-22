import assert from 'node:assert/strict';
import test from 'node:test';
import { currentDirectoryName, directorySwipeTarget, recordDirectoryVisit, sameDirectory } from '../src/directoryNavigation.ts';

test('the folder header displays only the current directory name', () => {
  assert.equal(currentDirectoryName('Downloads', []), 'Downloads');
  assert.equal(currentDirectoryName('Downloads', ['びあ', '1801178977']), '1801178977');
});

test('root has no parent and only returns to the last viewed media on a right swipe', () => {
  assert.equal(directorySwipeTarget([], 'right', [], false), null);
  assert.deepEqual(directorySwipeTarget([], 'right', [], true), { type: 'lastMedia' });
  assert.equal(directorySwipeTarget([], 'left', [], true), null);
  // From the top list a left swipe reopens the folder just left.
  assert.deepEqual(directorySwipeTarget([], 'left', [['gallery']], true), { type: 'directory', path: ['gallery'] });
});

test('back and forward follow the visited directories without retaining abandoned paths', () => {
  const a = ['a'], b = ['a', 'b'], c = ['a', 'c'];
  let history = recordDirectoryVisit(b, a, []);
  assert.deepEqual(history, [b]);
  assert.deepEqual(directorySwipeTarget(a, 'left', history, false), { type: 'directory', path: b });
  history = recordDirectoryVisit(a, [], history);
  assert.deepEqual(history, [b, a]);
  history = recordDirectoryVisit([], a, history);
  assert.deepEqual(history, [b]);
  assert.deepEqual(recordDirectoryVisit(a, c, history), []);
  assert.deepEqual(directorySwipeTarget(b, 'right', [], false), { type: 'directory', path: a });
  assert.equal(sameDirectory(['a'], ['a']), true);
  assert.equal(sameDirectory(['a'], ['b']), false);
});

test('a drag goes through when far enough or flicked the same way', async () => {
  const { swipeCommits } = await import('../src/directoryNavigation.ts');
  assert.equal(swipeCommits(200, 0, 400), true);
  assert.equal(swipeCommits(-200, 0, 400), true);
  assert.equal(swipeCommits(60, 900, 400), true);
  assert.equal(swipeCommits(60, 100, 400), false);
  assert.equal(swipeCommits(60, -900, 400), false);
});
