import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('the library screen lends its card to the file actions', async () => {
  // Which operations report success is checked by running them, in fileActionsBehavior.
  assert.match(await read('../app/index.tsx'), /succeed: notices\.succeed,/);
});

test('the move sheet reports its new folder on its own card, not in a popup', async () => {
  const sheet = await read('../src/MoveSheet.tsx');
  assert.match(sheet, /if \(created\) notices\.succeed\(\);\s*else notices\.setNotice\(text\.renameBlocked\);/);
  assert.match(sheet, /\{status\.card\}/);
  assert.match(sheet, /\{status\.panel\}/);
  assert.doesNotMatch(await read('../app/index.tsx'), /Alert\.alert\(text\.createFolder/);
});

test('trash and history report success on the status card', async () => {
  const trash = await read('../app/trash.tsx');
  assert.match(trash, /else if \(!choose\.length\) notices\.succeed\(\);/);
  assert.match(trash, /if \(await purgeTrashEntry\([^;]*\)\) notices\.succeed\(\);\s*else tellFailure\(text\.purgeFailed\);/);
  const history = await read('../app/history.tsx');
  assert.equal(history.match(/await reload\(scope\);\s*notices\.succeed\(\);/g)?.length, 2);
});

test('favorites and security show their messages on the status card', async () => {
  for (const path of ['../app/favorites.tsx', '../app/security.tsx']) {
    const screen = await read(path);
    assert.match(screen, /useStatusCard\(/, path);
    assert.match(screen, /\{status\.card\}/, path);
    assert.match(screen, /\{status\.panel\}/, path);
    assert.doesNotMatch(screen, /accessibilityRole="alert"/, path);
  }
});
