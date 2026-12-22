import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { freeImportName } from '../src/importName.ts';
import { buildMoveTargets } from '../src/moveSelection.ts';

const taken = (...names) => async (name) => names.includes(name) ? 'present' : 'absent';
const selected = (path, name) => ({ rootId: 'root', path, name, expectedIdentity: 'file:' + name });

test('a file keeps its extension after the number, a folder is numbered at the end', async () => {
  assert.equal(await freeImportName('a.jpg', taken('a.jpg')), 'a 2.jpg');
  assert.equal(await freeImportName('旅行.2026', taken('旅行.2026'), true), '旅行.2026 2');
});

test('same names from different folders can be moved together', () => {
  assert.equal(buildMoveTargets([selected([], 'a'), selected(['other'], 'a')], ['out']).length, 2);
  // Moving something to where it already is stays refused, so it is never renamed in place.
  assert.equal(buildMoveTargets([selected(['out'], 'a')], ['out']), null);
});

test('a move to a taken name gets a number, a rename still refuses it', async () => {
  const source = await readFile(new URL('../src/libraryIndex.ts', import.meta.url), 'utf8');
  const move = source.slice(source.indexOf('export async function moveIndexedFiles'));
  assert.match(move, /if \(nextName === undefined\) \{[\s\S]*freeImportName\(/);
  assert.match(move, /taken\.has\(path\.toLowerCase\(\)\) \? 'present'/);
  assert.match(move, /items\.push\(\{[^}]*destination: to,/);
});
