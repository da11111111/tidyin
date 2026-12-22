import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { markLibraryChanged, takeLibraryChanged } from '../src/libraryChanged.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('a change made elsewhere is taken once', () => {
  assert.equal(takeLibraryChanged(), false);
  markLibraryChanged();
  assert.equal(takeLibraryChanged(), true);
  assert.equal(takeLibraryChanged(), false);
});

test('restoring from the trash makes the library read its listing again', () => {
  assert.match(read('../app/trash.tsx'), /markLibraryChanged\(\)/);
  const navigation = read('../src/useLibraryNavigation.ts');
  assert.match(navigation, /const changed = takeLibraryChanged\(\);/);
  // Without a change, returning to the tab still leaves the list untouched.
  assert.match(navigation, /!restoring && !changed && !openingRef\.current && visible\.status === 'complete'/);
});
