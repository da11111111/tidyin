import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { searchIndexedFolders } from '../src/searchFolders.ts';

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`CREATE TABLE items (root_id TEXT, kind TEXT, name TEXT, display_name TEXT, relative_path TEXT, state TEXT)`);
const put = sqlite.prepare('INSERT INTO items VALUES (?, ?, ?, ?, ?, ?)');
put.run('r', 'folder', 'Trip', null, 'Trip', 'active');
put.run('r', 'folder', 'Summer Trip', '夏の旅', 'Trip/Summer Trip', 'active');
put.run('r', 'folder', 'trip-old', null, 'gone/trip-old', 'trashed');
put.run('r', 'photo', 'trip.jpg', null, 'trip.jpg', 'active');
put.run('other', 'folder', 'Trip', null, 'Trip', 'active');
put.run('r', 'folder', 'trip', null, '.tidyin-trash-0123456789abcdef0123456789abcdef/trip', 'active');
const db = { getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args) };

test('every indexed folder below the place is found, whatever lists are saved', async () => {
  assert.deepEqual(await searchIndexedFolders(db, 'r', [], 'ｔｒｉｐ'), [
    { path: ['Trip'], label: 'Trip', location: '' },
    { path: ['Trip', 'Summer Trip'], label: '夏の旅', location: 'Trip' },
  ]);
  assert.deepEqual((await searchIndexedFolders(db, 'r', ['Trip'], '旅')).map(({ label, location }) => [label, location]), [['夏の旅', '']]);
  assert.deepEqual(await searchIndexedFolders(db, 'r', [], '  '), []);
});

test('the move sheet searches the index', async () => {
  const sheet = await readFile(new URL('../src/MoveSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /search\(\[\], term\)/);
  assert.doesNotMatch(sheet, /searchLibrary\(/);
});
