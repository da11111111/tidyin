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
  assert.equal(directorySwipeTarget([], 'left', [['gallery']], true), null);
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
