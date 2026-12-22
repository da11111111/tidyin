import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { withoutEntries } from '../src/hideEntries.ts';

const listing = { status: 'complete', rootId: 'r', entries: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] };

test('the chosen entries leave the list together and the rest stay', () => {
  assert.deepEqual(withoutEntries(listing, ['dir'], ['dir/a', 'dir/c']).entries, [{ name: 'b' }]);
  assert.equal(listing.entries.length, 3);
  assert.deepEqual(withoutEntries(listing, [], ['a']).entries, [{ name: 'b' }, { name: 'c' }]);
  const other = { status: 'unselected' };
  assert.equal(withoutEntries(other, [], ['a']), other);
});

test('deleting hides the entries before the files move and brings them back if it cannot finish', async () => {
  const source = await readFile(new URL('../src/useLibraryFileActions.ts', import.meta.url), 'utf8');
  const action = source.slice(source.indexOf('async function confirmTrashConfirmation'), source.indexOf('function restoreHere'));
  assert.ok(action.indexOf('setListing(withoutEntries(') < action.indexOf('await trashSelected('));
  assert.match(action, /finally \{\s+if \(!refreshedList\) setListing\(before\);/);
});

test('moving hides the entries at once and brings them back if nothing moved', async () => {
  const source = await readFile(new URL('../src/useLibraryFileActions.ts', import.meta.url), 'utf8');
  const action = source.slice(source.indexOf('function runChange('), source.indexOf('function toggleSelection('));
  assert.ok(action.indexOf('setListing(withoutEntries(') < action.indexOf('await moveIndexedFiles('));
  // A rename keeps its entry on screen.
  assert.match(action, /const leaving = nextName === undefined;/);
  assert.match(action, /finally \{\s+if \(leaving && !moved\) setListing\(before\);/);
});

test('the same list is kept when nothing in it leaves, so a search is not started again', () => {
  assert.equal(withoutEntries(listing, [], ['sub/a']), listing);
});
