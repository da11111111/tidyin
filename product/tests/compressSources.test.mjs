import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('the new ZIP is pointed out in the list', async () => {
  // That the new file is reported is checked by running it, in fileActionsBehavior.
  const screen = await read('../app/index.tsx');
  assert.match(screen, /requested: params\.highlight \?\? created\?\.name, folder: params\.openFolder \?\? created\?\.folder/);
});
