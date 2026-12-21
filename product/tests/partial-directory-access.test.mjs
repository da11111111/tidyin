import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { partialEntryKey, readPartialDirectoryAccess } from '../src/partialDirectoryAccess.ts';

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(`CREATE TABLE roots (id TEXT, access_state TEXT);
    CREATE TABLE items (id TEXT, root_id TEXT, parent_id TEXT, kind TEXT, name TEXT,
      relative_path TEXT, provider_id TEXT, state TEXT);
    INSERT INTO roots VALUES ('root', 'accessible'), ('other', 'accessible');
    INSERT INTO items VALUES
      ('folder', 'root', NULL, 'folder', 'folder', 'folder', 'folder-id', 'active'),
      ('photo', 'root', 'folder', 'photo', 'a.jpg', 'folder/a.jpg', 'photo-id', 'active'),
      ('duplicate', 'root', 'folder', 'video', 'b.mp4', 'folder/b.mp4', 'duplicate-id', 'active'),
      ('trash', 'root', NULL, 'video', 'old.mp4', 'old.mp4', 'duplicate-id', 'trashed'),
      ('other', 'other', NULL, 'photo', 'a.jpg', 'a.jpg', 'photo-id', 'active');`);
  const db = {
    getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args),
  };
  return { db, sqlite };
}

const entry = (name, kind, stableIdentity) => ({ name, kind, stableIdentity });

test('partial access matches only unique existing rows without modifying the index', async (t) => {
  const { db, sqlite } = fixture(t);
  const entries = [entry('a.jpg', 'photo', 'photo-id'), entry('b.mp4', 'video', 'duplicate-id'),
    entry('new.jpg', 'photo', 'new-id')];
  const before = sqlite.prepare('SELECT * FROM items ORDER BY id').all();
  const keys = await readPartialDirectoryAccess(db, 'root', ['folder'], entries, async () => 'folder-id');
  assert.deepEqual([...keys], [partialEntryKey(entries[0])]);
  assert.deepEqual(sqlite.prepare('SELECT * FROM items ORDER BY id').all(), before);
});

test('partial access rejects mismatched parents, duplicate names, kinds and invalid paths', async (t) => {
  const { db } = fixture(t);
  const photo = entry('a.jpg', 'photo', 'photo-id');
  assert.equal((await readPartialDirectoryAccess(db, 'root', ['folder'], [photo], async () => 'wrong')).size, 0);
  assert.equal((await readPartialDirectoryAccess(db, 'root', ['folder'], [photo, photo], async () => 'folder-id')).size, 0);
  assert.equal((await readPartialDirectoryAccess(db, 'root', ['folder'], [{ ...photo, kind: 'video' }], async () => 'folder-id')).size, 0);
  assert.equal((await readPartialDirectoryAccess(db, 'root', ['..'], [photo], async () => assert.fail())).size, 0);
  assert.equal((await readPartialDirectoryAccess(db, 'missing', [], [photo], async () => assert.fail())).size, 0);
});
