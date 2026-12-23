import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { freeImportName } from '../src/importName.ts';

const taken = (...names) => async (name) => (names.includes(name) ? 'present' : 'absent');

test('a free name is kept and a taken one gets the next number before the extension', async () => {
  assert.equal(await freeImportName('a.jpg', taken()), 'a.jpg');
  assert.equal(await freeImportName('a.jpg', taken('a.jpg')), 'a 2.jpg');
  assert.equal(await freeImportName('a.jpg', taken('a.jpg', 'a 2.jpg')), 'a 3.jpg');
  assert.equal(await freeImportName('README', taken('README')), 'README 2');
  assert.equal(await freeImportName('.hidden', taken('.hidden')), '.hidden 2');
});

test('a name whose state cannot be read is not guessed', async () => {
  assert.equal(await freeImportName('a.jpg', async () => 'unknown'), null);
});

test('imports add identical files under another name instead of skipping them', async () => {
  const source = await readFile(new URL('../src/importFiles.ts', import.meta.url), 'utf8');
  assert.match(source, /operation\.kind === 'import'/);
  assert.match(source, /freeImportName\(/);
  assert.doesNotMatch(source, /sameImportedBytes|'duplicate'/);
});
