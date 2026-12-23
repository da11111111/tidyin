import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the move sheet writes a place as a path that starts with the real folder name', async () => {
  const sheet = await readFile(new URL('../src/MoveSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /const rootName = complete\?\.label \?\? text\.home;/);
  assert.match(sheet, /text\.moveLocation\(\[rootName, \.\.\.row\.location\.split\(' \/ '\)\.filter\(Boolean\)\]\.join\(' › '\)\)/);
  assert.match(sheet, /const name = \[rootName, \.\.\.path\.slice\(0, -1\),/);
  assert.match(sheet, /ellipsizeMode="head"/);
});
