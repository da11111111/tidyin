import assert from 'node:assert/strict';
import test from 'node:test';
import { isReservedTrashPath } from '../src/trashPaths.ts';

test('protects the private trash and all its children at the root', () => {
  const name = '.tidyin-trash-0123456789abcdef0123456789abcdef';
  assert.equal(isReservedTrashPath([name]), true);
  assert.equal(isReservedTrashPath([name, 'photo.jpg']), true);
  assert.equal(isReservedTrashPath(['Documents', name]), false);
  assert.equal(isReservedTrashPath(['.tidyin-trash-not-an-id']), false);
  assert.equal(isReservedTrashPath([]), false);
});
