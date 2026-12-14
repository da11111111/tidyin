import assert from 'node:assert/strict';
import test from 'node:test';

import { listVisible } from '../src/libraryOrder.ts';

const folder = { name: 'Folder', kind: 'folder' };
const two = { name: 'Photo 2', kind: 'photo', sizeBytes: 2 };
const ten = { name: 'Photo １０', kind: 'photo', sizeBytes: 10 };
const unknown = { name: 'Photo 1', kind: 'photo' };
const entries = [ten, unknown, two, folder];
const order = { field: 'name', descending: false, foldersFirst: true };

test('sorts names naturally and matches Unicode-equivalent search terms', () => {
  assert.deepEqual(listVisible(entries, '', order, 'all'), [folder, unknown, two, ten]);
  assert.deepEqual(listVisible(entries, 'PHOTO 10', order, 'photo'), [ten]);
});

test('places unknown metadata last in either direction and keeps folder priority independent', () => {
  assert.deepEqual(listVisible(entries, '', { ...order, field: 'sizeBytes' }, 'all'),
    [folder, two, ten, unknown]);
  assert.deepEqual(listVisible(entries, '', { ...order, field: 'sizeBytes', descending: true }, 'all'),
    [folder, ten, two, unknown]);
});
