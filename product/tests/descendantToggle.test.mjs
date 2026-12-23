import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { showsDescendantToggle } from '../src/descendantToggle.ts';

const listing = (...kinds) => ({ status: 'complete', entries: kinds.map((kind) => ({ kind })) });
const nested = listing('file', 'folder');
const flat = listing('file', 'media');

test('the book icon appears only where the folder holds another folder', () => {
  assert.equal(showsDescendantToggle(nested, 1, false, false), true);
  assert.equal(showsDescendantToggle(flat, 1, false, false), false);
  assert.equal(showsDescendantToggle(listing(), 2, false, false), false);
  assert.equal(showsDescendantToggle({ status: 'needs_access' }, 1, false, false), false);
});

test('the top list never shows it and returning to the top hides it at once', () => {
  assert.equal(showsDescendantToggle(nested, 0, false, false), false);
  assert.equal(showsDescendantToggle(nested, 1, true, false), false);
  assert.equal(showsDescendantToggle(nested, 2, true, false), true);
});

test('it stays while it is on so that it can be turned off', () => {
  assert.equal(showsDescendantToggle(flat, 1, false, true), true);
});

test('the screen uses this condition', async () => {
  const screen = await readFile(new URL('../app/index.tsx', import.meta.url), 'utf8');
  assert.match(screen, /descendantsOffered=\{showsDescendantToggle\(listing, path\.length, returning, showDescendants\)\}/);
  assert.match(await readFile(new URL('../src/LibraryToolbar.tsx', import.meta.url), 'utf8'), /<SlidingSlot shown=\{descendantsOffered\}/);
  // Not offered means gone once it has slid away, and not to be pressed on the way.
  const slot = await readFile(new URL('../src/SlidingSlot.tsx', import.meta.url), 'utf8');
  assert.match(slot, /if \(!mounted\) return null;/);
  assert.match(slot, /pointerEvents=\{shown \? 'auto' : 'none'\}/);
});
