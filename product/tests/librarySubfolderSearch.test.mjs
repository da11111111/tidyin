import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { collectLibrary, searchLibrary } from '../src/searchLibrary.ts';

const folder = (name, stableIdentity) => ({ name, kind: 'folder', stableIdentity });
const photo = (name) => ({ name, kind: 'photo', stableIdentity: 'file:' + name });
const listing = (...entries) => ({ status: 'complete', rootId: 'root', entries });
const signal = () => new AbortController().signal;
const read = (tree) => async (path) => tree[path.join('/')] ?? { status: 'incomplete' };

test('the search collects every level with the folder each entry is in', async () => {
  const found = await collectLibrary(read({ '': listing(folder('風景', 'folder:1:2:3:0')),
    '風景': listing(photo('富士山.jpg')) }), 'root', signal());
  assert.deepEqual(found.matches.map((item) => [item.parentPath, item.name]), [[[], '風景'], [['風景'], '富士山.jpg']]);
  assert.equal(found.partial, false);
});

test('share folders created in the same second are all searched, and a loop still ends', async () => {
  const same = 'folder:0:0:100:0';
  const found = await searchLibrary(read({ '': listing(folder('a', same), folder('b', same)),
    a: listing(photo('x-a.jpg')), b: listing(photo('x-b.jpg')) }), 'root', 'x-', signal());
  assert.deepEqual(found.matches.map((item) => item.name).sort(), ['x-a.jpg', 'x-b.jpg']);
  const loop = await searchLibrary(async () => listing(folder('again', same)), 'root', 'again', signal());
  assert.equal(loop.partial, true);
  assert.equal(loop.matches.length, 65);
});

test('the screen searches below the folder, labels the folder and reveals a result there', async () => {
  const [hook, screen, entry] = await Promise.all(['../src/useLibraryResults.ts', '../app/index.tsx',
    '../src/LibraryEntry.tsx'].map((path) => readFile(new URL(path, import.meta.url), 'utf8')));
  assert.match(hook, /collectLibrary\(\(inner\) => readIndexedDirectory\(db, source\.rootId, \[\.\.\.path, \.\.\.inner\]\)/);
  assert.match(screen, /router\.setParams\(\{ openFolder: parent\.join\('\/'\) \|\| '\/', highlight: name \}\)/);
  assert.match(entry, /displayParent\.slice\(path\.length\)/);
  assert.match(entry, /if \(ctx\.reveal && !folder && parent\.length > path\.length\) ctx\.reveal\(parent, item\.name\);/);
});
