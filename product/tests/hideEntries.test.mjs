import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { isLeaving } from '../src/hideEntries.ts';
import { searchIndexedBelow } from '../src/searchFolders.ts';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('a leaving entry and everything inside a leaving folder are hidden', () => {
  const leaving = new Set(['dir/a', 'dir/sub']);
  assert.equal(isLeaving(leaving, ['dir', 'a']), true);
  assert.equal(isLeaving(leaving, ['dir', 'sub', 'deep.jpg']), true);
  assert.equal(isLeaving(leaving, ['dir', 'ab']), false);
  assert.equal(isLeaving(null, ['dir', 'a']), false);
});

test('deleting and moving hide entries in every view and bring back what stayed', async () => {
  const actions = await read('../src/useLibraryFileActions.ts');
  const trash = actions.slice(actions.indexOf('async function confirmTrashConfirmation'), actions.indexOf('function restoreHere'));
  assert.ok(trash.indexOf('setLeavingPaths(new Set(') < trash.indexOf('await trashSelected('));
  assert.match(trash, /finally \{\s+setLeavingPaths\(null\);/);
  const move = actions.slice(actions.indexOf('function runChange('), actions.indexOf('function toggleSelection('));
  assert.ok(move.indexOf('setLeavingPaths(new Set(') < move.indexOf('await moveIndexedFiles('));
  assert.match(move, /if \(nextName === undefined\)/);
  // Cleared only after the refreshed list is in place, or the moved entries would flash back.
  const run = actions.slice(actions.indexOf('function runOperation('), actions.indexOf('function runChange('));
  assert.ok(run.indexOf('setListing(refreshed.listing)') < run.indexOf('setLeavingPaths(null)'));
  assert.match(await read('../src/useLibraryResults.ts'), /!isLeaving\(leavingPaths,/);
});

test('the search below a folder reads the index, not the saved lists', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE items (root_id TEXT, kind TEXT, name TEXT, display_name TEXT, relative_path TEXT,
    state TEXT, provider_id TEXT, size_bytes INTEGER, modified_at INTEGER, added_at INTEGER)`);
  const put = sqlite.prepare('INSERT INTO items (root_id, kind, name, display_name, relative_path, state) VALUES (?, ?, ?, ?, ?, ?)');
  put.run('r', 'folder', 'a', 'A', 'a', 'active');
  put.run('r', 'folder', 'b', 'B', 'a/b', 'active');
  put.run('r', 'photo', 'c.jpg', null, 'a/b/c.jpg', 'active');
  put.run('r', 'photo', 'gone.jpg', null, 'a/gone.jpg', 'trashed');
  put.run('r', 'photo', 'out.jpg', null, 'out.jpg', 'active');
  const db = { getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args) };
  const found = await searchIndexedBelow(db, 'r', ['a']);
  assert.deepEqual(found.map((item) => [item.name, item.parentPath, item.parentDisplayPath]), [
    ['b', ['a'], undefined],
    ['c.jpg', ['a', 'b'], ['a', 'B']],
  ]);
  assert.match(await read('../src/useLibraryResults.ts'), /searchIndexedBelow\(db, source\.rootId, path\)/);
});
