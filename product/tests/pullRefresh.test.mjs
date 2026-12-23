import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the list is given its own refresh control, which the gesture list does not build itself', async () => {
  const source = await readFile(new URL('../app/index.tsx', import.meta.url), 'utf8');
  assert.match(source, /refreshControl=\{<RefreshControl refreshing=\{pulled\}/);
  assert.match(source, /load\(path, false, true\)\.finally\(\(\) => setPulled\(false\)\)/);
  assert.doesNotMatch(source, /refreshing=\{loading\}/);
});

test('refreshing the folder on screen swaps the list once, when it is complete', async () => {
  const source = await readFile(new URL('../src/useLibraryNavigation.ts', import.meta.url), 'utf8');
  const early = source.slice(source.indexOf('onListing: (initial) => {'));
  // The first frame has no added dates yet, so showing it would shuffle the list and back.
  assert.match(early.slice(0, early.indexOf('setListing(initial)')), /if \(!isCurrent\(\) \|\| \(force && sameDirectory\(segments, previousPath\)\)\) return;/);
});
