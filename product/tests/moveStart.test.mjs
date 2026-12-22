import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('the move sheet opens one folder up and still searches every folder', async () => {
  const [sheet, screen] = await Promise.all([read('../src/MoveSheet.tsx'), read('../app/index.tsx')]);
  assert.match(screen, /<MoveSheet items=\{moving\} start=\{path\.slice\(0, -1\)\}/);
  assert.match(sheet, /useState<readonly string\[\]>\(start\)/);
  assert.match(sheet, /search\(\[\], term\)/);
});
