import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('the move sheet opens at the folder on screen and still searches every folder', async () => {
  const [sheet, screen] = await Promise.all([read('../src/MoveSheet.tsx'), read('../src/LibraryMoveSheet.tsx')]);
  assert.match(screen, /<MoveSheet items=\{moving\} start=\{path\}/);
  assert.match(sheet, /useState<readonly string\[\]>\(start\)/);
  assert.match(sheet, /search\(\[\], term\)/);
});
