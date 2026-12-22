import assert from 'node:assert/strict';
import test from 'node:test';
import { folderPreviewEntries } from '../src/folderPreview.ts';

test('a folder preview shows folders first in natural name order and counts the rest', () => {
  const entry = (name, kind = 'photo') => ({ name, kind, stableIdentity: null });
  const { shown, rest } = folderPreviewEntries([entry('10.jpg'), entry('2.jpg'), entry('b', 'folder')], 2);
  assert.deepEqual(shown.map((item) => item.name), ['b', '2.jpg']);
  assert.equal(rest, 1);
  assert.deepEqual(folderPreviewEntries([]), { shown: [], rest: 0 });
});
