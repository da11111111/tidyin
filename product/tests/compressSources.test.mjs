import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('compressed items are removed only after the ZIP is confirmed, and the user is told beforehand', async () => {
  const source = await read('../src/useLibraryFileActions.ts');
  const request = source.slice(source.indexOf('function requestZip('), source.indexOf('function requestExtract('));
  assert.match(request, /Alert\.prompt\(text\.archiveName, text\.compressRemovesSources/);
  assert.match(request, /retireAfterVerifiedExtraction\(result, signal, \(\) => retireSources\(items\)/);
  assert.ok(request.indexOf('await createZipFile') < request.indexOf('retireAfterVerifiedExtraction'));
});

test('the new ZIP is pointed out in the list', async () => {
  const [actions, screen] = await Promise.all([read('../src/useLibraryFileActions.ts'), read('../app/index.tsx')]);
  assert.match(actions, /if \(result === 'committed'\) onCreated\(path, filename\);/);
  assert.match(screen, /requested: params\.highlight \?\? created\?\.name, folder: params\.openFolder \?\? created\?\.folder/);
});
