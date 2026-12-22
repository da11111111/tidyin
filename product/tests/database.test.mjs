import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { migrate, readSetting, readTheme, saveSetting, saveTheme } from '../src/database.ts';
import { applyDirectoryScan } from '../src/directoryIndex.ts';
import { recordDirectoryListing } from '../src/directoryRegistration.ts';
import { advanceJournalItem, recordMovePlan } from '../src/operationJournal.ts';
import { runFileMove } from '../src/runFileMove.ts';
import { getFavorites, getPlaybackHistory, readAlbumCover, resetAlbumCover, saveAlbumCover, saveVerifiedAlbumCover, savePlayback, setFavorite } from '../src/mediaIndex.ts';
import { limitHistory } from '../src/playbackSettings.ts';
import { finishFileImport, recordCheckedImport, startFileImport } from '../src/importJournal.ts';
import { removeFinishedTrashRecord } from '../src/trashRecords.ts';
import { removePurgedIndexItems } from '../src/trashPurgeIndex.ts';

function openFixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...parameters) => sqlite.prepare(sql).get(...parameters),
    getAllAsync: async (sql, ...parameters) => sqlite.prepare(sql).all(...parameters),
    runAsync: async (sql, ...parameters) => sqlite.prepare(sql).run(...parameters),
  };
  const db = {
    ...query,
    async withExclusiveTransactionAsync(work) {
      sqlite.exec('BEGIN EXCLUSIVE;');
      try {
        await work(query);
        sqlite.exec('COMMIT;');
      } catch (error) {
        sqlite.exec('ROLLBACK;');
        throw error;
      }
    },
  };
  return { db, sqlite };
}

test('creates the schema and preserves settings when opened again', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.prepare('INSERT INTO settings VALUES (?, ?, ?)').run('theme', '"dark"', 1);
  await migrate(db);
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 8);
  assert.equal(sqlite.prepare('PRAGMA foreign_keys;').get().foreign_keys, 1);
  assert.equal(sqlite.prepare('SELECT value_json FROM settings WHERE key = ?').get('theme').value_json, '"dark"');
});

test('leaves a future schema version unchanged', async (t) => {
  const { db, sqlite } = openFixture(t);
  sqlite.exec('PRAGMA user_version = 10;');
  await assert.rejects(migrate(db), /Unsupported tidyin database version/);
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 10);
  assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'settings'").get(), undefined);
});

test('opens a version 9 database without changing existing data or its version', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.prepare('INSERT INTO settings VALUES (?, ?, ?)').run('theme', '"dark"', 1);
  sqlite.exec('PRAGMA user_version = 9;');
  await migrate(db);
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 9);
  assert.equal(await readTheme(db), 'dark');
});

test('migrates a phase 2 database without losing theme settings', async (t) => {
  const { db, sqlite } = openFixture(t);
  sqlite.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT, updated_at INTEGER);
    INSERT INTO settings VALUES ('theme', '"light"', 1);
    PRAGMA user_version = 1;
  `);
  await migrate(db);
  assert.equal(await readTheme(db), 'light');
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 8);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('roots', 'items', 'operations', 'operation_items')").get().count, 4);
});

test('migrates display names without altering existing paths or favorites', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    DROP TRIGGER snapshot_item_insert;
    DROP TRIGGER snapshot_item_delete;
    DROP TRIGGER snapshot_item_update;
    DROP TRIGGER snapshot_root_access;
    DROP TABLE directory_snapshots;
    ALTER TABLE items DROP COLUMN display_name;
    PRAGMA user_version = 6;
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
    VALUES ('folder', 'root', 'folder', 'provider-testsmb', 'provider-testsmb', 'folder-id', 1, 'active', 1);
  `);
  await setFavorite(db, 'root', 'folder', true, 1);
  await migrate(db);
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 8);
  assert.deepEqual({ ...sqlite.prepare('SELECT name, relative_path, display_name FROM items').get() },
    { name: 'provider-testsmb', relative_path: 'provider-testsmb', display_name: null });
  await applyDirectoryScan(db, { rootId: 'root', parentId: null }, { complete: true, entries: [
    { kind: 'folder', name: 'provider-testsmb', displayName: 'testsmb', stableIdentity: 'folder-id' },
  ] }, { createId: () => 'unused', now: 2 });
  const favorite = (await getFavorites(db, 'root', 10))[0];
  assert.equal(favorite.display_name, 'testsmb');
  assert.equal(favorite.name, 'provider-testsmb');
  assert.equal(favorite.relative_path, 'provider-testsmb');
  await migrate(db);
  assert.equal((await getFavorites(db, 'root', 10))[0].display_name, 'testsmb');
});

test('keeps one active path per root and rejects cross-root parents', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at) VALUES
      ('a', 'a', 'fixture', 'A', 'accessible', 1),
      ('b', 'b', 'fixture', 'B', 'accessible', 1);
  `);
  const put = sqlite.prepare(`
    INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES (?, ?, ?, 'folder', 'photos', ?, 1, ?, 1)
  `);
  put.run('current', 'a', null, 'photos', 'active');
  put.run('old', 'a', null, 'photos', 'missing_pending');
  put.run('other', 'b', null, 'photos', 'active');
  assert.throws(() => put.run('duplicate', 'a', null, 'photos', 'active'), /UNIQUE/);
  assert.throws(() => put.run('invalid', 'b', 'current', 'photos/other', 'active'), /FOREIGN KEY/);
});

test('stores each choice and defaults to system on a new database', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  assert.equal(await readTheme(db), 'system');
  for (const choice of ['dark', 'light', 'system']) {
    await saveTheme(db, choice);
    assert.equal(await readTheme(db), choice);
  }
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM settings WHERE key = 'theme'").get().count, 1);
});

test('permanent delete confirmation defaults to false and persists the selected state', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  assert.equal(await readSetting(db, 'permanentDeleteOnDelete'), undefined);
  await saveSetting(db, 'permanentDeleteOnDelete', true);
  assert.equal(await readSetting(db, 'permanentDeleteOnDelete'), true);
  await migrate(db);
  assert.equal(await readSetting(db, 'permanentDeleteOnDelete'), true);
  await saveSetting(db, 'permanentDeleteOnDelete', false);
  assert.equal(await readSetting(db, 'permanentDeleteOnDelete'), false);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM settings WHERE key = 'permanentDeleteOnDelete'").get().count, 1);
});

test('falls back for malformed or unknown stored theme values', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  await saveTheme(db, 'dark');
  for (const value of ['{', '"ultraviolet"', 'null']) {
    sqlite.prepare("UPDATE settings SET value_json = ? WHERE key = 'theme'").run(value);
    assert.equal(await readTheme(db), 'system');
  }
});

test('applies full listings atomically and preserves identities during name swaps', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
  `);
  const photo = (name, stableIdentity) => ({ name, stableIdentity, kind: 'photo' });
  const scope = { rootId: 'root', parentId: null };
  let number = 0;
  const options = { createId: () => `id${++number}`, now: 10 };
  const rows = () => sqlite.prepare('SELECT id, name, state, added_at FROM items ORDER BY id;').all()
    .map((row) => Array.from(Object.values(row)));

  await applyDirectoryScan(db, scope, { complete: true, entries: [photo('a.jpg', 'a'), photo('b.jpg', 'b')] }, options);
  assert.deepEqual(rows(), [['id1', 'a.jpg', 'active', 10], ['id2', 'b.jpg', 'active', 10]]);
  const swapped = { complete: true, entries: [photo('b.jpg', 'a'), photo('a.jpg', 'b')] };
  assert.equal((await applyDirectoryScan(db, scope, swapped, options)).added, 0);
  assert.deepEqual(rows(), [['id1', 'b.jpg', 'active', 10], ['id2', 'a.jpg', 'active', 10]]);

  assert.deepEqual(await applyDirectoryScan(db, scope, { complete: false, entries: [] }, options),
    { status: 'deferred', reason: 'provider' });
  assert.deepEqual(rows(), [['id1', 'b.jpg', 'active', 10], ['id2', 'a.jpg', 'active', 10]]);

  const replacement = { complete: true, entries: [photo('b.jpg', 'other')] };
  await assert.rejects(applyDirectoryScan(db, scope, replacement, { ...options, createId: () => 'id1' }), /UNIQUE/);
  assert.deepEqual(rows(), [['id1', 'b.jpg', 'active', 10], ['id2', 'a.jpg', 'active', 10]]);
  await applyDirectoryScan(db, scope, replacement, options);
  assert.deepEqual(rows(), [
    ['id1', 'b.jpg', 'missing_pending', 10], ['id2', 'a.jpg', 'missing_pending', 10],
    ['id3', 'b.jpg', 'active', 10],
  ]);
});

test('records move intent and requires destination verification before source removal', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES ('item', 'root', 'photo', 'a.jpg', 'a.jpg', 1, 'active', 1);
  `);
  const entry = { id: 'step', itemId: 'item', source: 'a.jpg', destination: 'b.jpg', fingerprint: null };
  await assert.rejects(recordMovePlan(db, {
    id: 'partial', rootId: 'root', items: [entry, { ...entry, id: 'stale', source: 'old.jpg' }], now: 1,
  }), /no longer matches/);
  assert.equal(sqlite.prepare("SELECT id FROM operations WHERE id = 'partial';").get(), undefined);
  await recordMovePlan(db, { id: 'op', rootId: 'root', items: [entry], now: 2 });
  const ids = { operation: 'op', item: 'step' };
  assert.equal(await advanceJournalItem(db, ids, 'planned', 'running'), true);
  assert.equal(await advanceJournalItem(db, ids, 'planned', 'running'), false);
  await assert.rejects(advanceJournalItem(db, ids, 'running', 'source_removed'), /Invalid operation/);
  assert.equal(await advanceJournalItem(db, ids, 'running', 'destination_verified'), true);
  assert.equal(await advanceJournalItem(db, ids, 'destination_verified', 'source_removed'), true);
});

test('a confirmed file move commits the index and journal together while keeping the original ID', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES ('file', 'root', 'photo', 'a.jpg', 'a.jpg', 1, 'active', 1),
           ('folder', 'root', 'folder', 'photos', 'photos', 1, 'active', 1);
  `);
  await recordMovePlan(db, {
    id: 'op', rootId: 'root', now: 1,
    items: [{ id: 'step', itemId: 'file', source: 'a.jpg', destination: 'photos/b.jpg', fingerprint: 'content' }],
  });
  let path = 'a.jpg';
  const files = {
    observeFile: async (root, candidate) => {
      assert.equal(root, 'root');
      return candidate === path ? { state: 'present', fingerprint: 'content' } : { state: 'absent' };
    },
    moveExclusive: async (root, address) => {
      assert.equal(root, 'root');
      assert.equal(sqlite.prepare("SELECT state FROM operation_items WHERE id = 'step';").get().state, 'running');
      path = address.destination;
    },
  };
  assert.equal(await runFileMove(db, { operation: 'op', item: 'step' }, files), 'committed');
  const row = sqlite.prepare("SELECT parent_id, relative_path, added_at FROM items WHERE id = 'file';").get();
  assert.deepEqual({ ...row }, { parent_id: 'folder', relative_path: 'photos/b.jpg', added_at: 1 });
  assert.equal(sqlite.prepare("SELECT state FROM operations WHERE id = 'op';").get().state, 'committed');
});

test('a failed move with verified unchanged paths cancels the journal without changing the index', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES ('file', 'root', 'photo', 'a.jpg', 'a.jpg', 1, 'active', 1);
  `);
  await recordMovePlan(db, { id: 'op', rootId: 'root', now: 1,
    items: [{ id: 'step', itemId: 'file', source: 'a.jpg', destination: 'trash/b.jpg', fingerprint: 'identity' }] });
  const files = {
    observeFile: async (_root, path) => path === 'a.jpg'
      ? { state: 'present', fingerprint: 'identity' } : { state: 'absent' },
    moveExclusive: async () => { throw new Error('provider refused'); },
  };
  assert.equal(await runFileMove(db, { operation: 'op', item: 'step' }, files), 'blocked');
  assert.equal(sqlite.prepare("SELECT state FROM operation_items WHERE id = 'step';").get().state, 'cancelled');
  assert.equal(sqlite.prepare("SELECT state FROM operations WHERE id = 'op';").get().state, 'cancelled');
  assert.equal(sqlite.prepare("SELECT state FROM items WHERE id = 'file';").get().state, 'active');
});

test('moving a folder updates child paths while retaining their IDs and parent relationships', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES ('folder', 'root', NULL, 'folder', 'old', 'old', 1, 'active', 1),
           ('child', 'root', 'folder', 'photo', '字.jpg', 'old/字.jpg', 1, 'active', 1);
  `);
  const ids = { operation: 'op', item: 'step' };
  await recordMovePlan(db, {
    id: ids.operation, rootId: 'root', now: 1,
    items: [{ id: ids.item, itemId: 'folder', source: 'old', destination: 'renamed', fingerprint: 'folder-id' }],
  });
  let visible = 'old';
  const files = {
    observeFile: async (_root, path) => path === visible
      ? { state: 'present', fingerprint: 'folder-id' } : { state: 'absent' },
    moveExclusive: async (_root, address) => { visible = address.destination; },
  };
  assert.equal(await runFileMove(db, ids, files), 'committed');
  const child = sqlite.prepare("SELECT parent_id, relative_path FROM items WHERE id = 'child';").get();
  assert.deepEqual({ ...child }, { parent_id: 'folder', relative_path: 'renamed/字.jpg' });
});

test('favorites and history use the same item identity after a path change and isolate roots', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at) VALUES
      ('root', 'fixture', 'local', 'Fixture', 'accessible', 1), ('other', 'other', 'local', 'Other', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, added_at, state, scan_generation) VALUES
      ('movie', 'root', 'video', 'original.mov', 'original.mov', 1, 'active', 1),
      ('photo', 'root', 'photo', 'cover.jpg', 'cover.jpg', 1, 'active', 1),
      ('other-movie', 'other', 'video', 'original.mov', 'original.mov', 1, 'active', 1);
  `);
  const playback = { rootId: 'root', itemId: 'movie', positionMs: 0, durationMs: 1000, playedAt: 1,
    completed: false, enabled: true };
  assert.equal(await setFavorite(db, 'root', 'movie', true, 1), true);
  assert.equal(await setFavorite(db, 'other', 'movie', false, 1), false);
  assert.equal(await savePlayback(db, playback), true);
  assert.equal(await savePlayback(db, { ...playback, enabled: false, playedAt: 3, positionMs: 400 }), false);
  assert.equal(await savePlayback(db, { ...playback, itemId: 'photo', playedAt: 3 }), false);
  assert.equal(await savePlayback(db, { ...playback, playedAt: 0, positionMs: 300 }), false);

  sqlite.exec("UPDATE items SET name = 'moved.mov', relative_path = 'albums/moved.mov' WHERE id = 'movie';");
  assert.equal((await getFavorites(db, 'root', 10))[0].relative_path, 'albums/moved.mov');
  assert.deepEqual(await getFavorites(db, 'other', 10), []);
  assert.equal((await getPlaybackHistory(db, 'root', 10))[0].position_ms, 0);
  assert.equal((await getPlaybackHistory(db, 'root', 10))[0].name, 'moved.mov');
  assert.deepEqual(await getPlaybackHistory(db, 'other', 10), []);
  sqlite.exec("DELETE FROM items WHERE id = 'movie';");
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM playback_histories;').get().count, 0);
});

test('manual album covers survive cache clearing and follow the album identity', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
    VALUES ('album', 'root', NULL, 'folder', 'album', 'album', 'album-id', 1, 'active', 1),
           ('movie', 'root', 'album', 'video', 'movie.mov', 'album/movie.mov', 'movie-id', 1, 'active', 1);
  `);
  assert.equal(await saveAlbumCover(db, 'root', 'album/movie.mov', 'wrong-id', 'fixture', 250), false);
  assert.equal(await saveAlbumCover(db, 'root', 'album/movie.mov', 'movie-id', 'fixture', 250), true);
  sqlite.exec("DELETE FROM thumbnails; UPDATE items SET relative_path = 'renamed' WHERE id = 'album';");
  assert.equal(await readAlbumCover(db, 'root', 'renamed', 'album-id'), 'fixture');
  assert.equal(await readAlbumCover(db, 'root', 'renamed', 'replacement'), null);
  await resetAlbumCover(db, 'root', 'renamed', 'album-id');
  assert.equal(await readAlbumCover(db, 'root', 'renamed', 'album-id'), null);
});

test('verified covers can be saved from a partial listing without completing its index', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
    VALUES ('album', 'root', NULL, 'folder', 'album', 'album', 'album-id', 1, 'active', 1);
  `);
  assert.equal(await saveVerifiedAlbumCover(db, 'root', 'album/photo.jpg', 'photo-id', 'photo', 'photo-data', null), true);
  assert.equal(await readAlbumCover(db, 'root', 'album', 'album-id'), 'photo-data');
  assert.equal(await saveVerifiedAlbumCover(db, 'root', 'album/movie.mov', 'movie-id', 'video', 'frame-data', 250), true);
  assert.equal(await readAlbumCover(db, 'root', 'album', 'album-id'), 'frame-data');
  assert.equal(await saveVerifiedAlbumCover(db, 'root', 'album/movie.mov', 'different-id', 'video', 'bad', 0), false);
  assert.equal(await saveVerifiedAlbumCover(db, 'root', 'missing/photo.jpg', 'other', 'photo', 'bad', null), false);
  assert.equal(await saveVerifiedAlbumCover(db, 'root', '../photo.jpg', 'other', 'photo', 'bad', null), false);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM directory_snapshots').get().n, 0);
});

test('a verified folder can keep a cover even if the matching media index row is stale', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  await recordDirectoryListing(db, { rootId: 'root', label: 'Fixture', entries: [
    { name: 'album', kind: 'folder', stableIdentity: 'folder:verified' },
  ] }, []);
  await recordDirectoryListing(db, { rootId: 'root', label: 'Fixture', entries: [
    { name: 'photo.jpg', kind: 'photo', stableIdentity: 'old-photo' },
  ] }, ['album']);
  const observe = async (root, path) => {
    assert.deepEqual([root, path], ['root', 'album']);
    return { state: 'present', fingerprint: 'folder:verified' };
  };
  assert.equal(await saveVerifiedAlbumCover(db, 'root', 'album/photo.jpg', 'new-photo', 'photo', 'jpeg', null, observe), true);
  assert.equal(await readAlbumCover(db, 'root', 'album', 'folder:verified'), 'jpeg');
  assert.equal(sqlite.prepare('SELECT source_id FROM covers').get().source_id, null);
  assert.equal(sqlite.prepare("SELECT provider_id FROM items WHERE relative_path = 'album/photo.jpg'").get().provider_id, 'old-photo');
  const replacement = async () => ({ state: 'present', fingerprint: 'folder:replacement' });
  assert.equal(await saveVerifiedAlbumCover(db, 'root', 'album/photo.jpg', 'new-photo', 'photo', 'replacement-jpeg', null, replacement), true);
  assert.equal(await readAlbumCover(db, 'root', 'album', 'folder:replacement'), 'replacement-jpeg');
  assert.equal(await readAlbumCover(db, 'root', 'album', 'folder:verified'), null);
  assert.equal(sqlite.prepare("SELECT jpeg_base64 FROM covers JOIN items ON owner_id = id WHERE provider_id = 'folder:verified'").get().jpeg_base64, 'jpeg');
});

test('registers only verified folder ancestors and saves the cover when the root index is absent', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  const observe = async (_root, path) => path === 'missing'
    ? { state: 'unknown' } : { state: 'present', fingerprint: `folder:${path}` };
  assert.equal(await saveVerifiedAlbumCover(db, 'root', 'missing/album/movie.mp4', 'movie', 'video', 'bad', 100, observe, 'Root'), false);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM roots').get().n, 0);
  assert.equal(await saveVerifiedAlbumCover(db, 'root', 'parent/album/movie.mp4', 'movie', 'video', 'frame', 100, observe, 'Root'), true);
  assert.equal(await readAlbumCover(db, 'root', 'parent/album', 'folder:parent/album'), 'frame');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM items').get().n, 2);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM directory_snapshots').get().n, 0);
});

test('prunes old playback rows without modifying indexed files', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES ('older', 'root', 'video', 'one.mov', 'one.mov', 1, 'active', 1),
           ('newer', 'root', 'video', 'two.mov', 'two.mov', 1, 'active', 1);
    INSERT INTO playback_histories (item_id, position_ms, last_played_at) VALUES ('older', 0, 1), ('newer', 50, 2);
  `);
  await limitHistory(db, 1);
  assert.deepEqual((await getPlaybackHistory(db, 'root', 10)).map(({ id }) => id), ['newer']);
  assert.equal(sqlite.prepare('SELECT count(*) AS total FROM items').get().total, 2);
});

test('retains 30 recent videos and updates repeated playback without duplicates', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);`);
  const add = sqlite.prepare(`INSERT INTO items
    (id, root_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES (?, 'root', 'video', ?, ?, 1, 'active', 1)`);
  for (let index = 0; index < 31; index++) {
    const name = `video${index}.mov`;
    add.run(name, name, name);
    assert.equal(await savePlayback(db, { rootId: 'root', itemId: name, positionMs: 1, durationMs: 100,
      playedAt: index + 1, completed: false, enabled: true }), true);
  }
  assert.equal(await savePlayback(db, { rootId: 'root', itemId: 'video0.mov', positionMs: 5, durationMs: 100,
    playedAt: 100, completed: false, enabled: true }), true);
  await limitHistory(db, 30);
  const history = await getPlaybackHistory(db, 'root', 40);
  assert.equal(history.length, 30);
  assert.equal(history[0].id, 'video0.mov');
  assert.equal(history[0].position_ms, 5);
  assert.equal(history.some((row) => row.id === 'video1.mov'), false);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM items').get().count, 31);
});

test('records import staging and evidence before allowing a committed result', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`INSERT INTO roots (id, locator, provider, label, access_state, created_at)
               VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);`);
  assert.equal(await startFileImport(db, 'root', [], '../original.jpg', 'token'), null);
  const task = await startFileImport(db, 'root', ['album'], 'original.jpg', 'token');
  assert.match(task.staged, /^album\/\.tidyin-import-[a-f0-9]{32}\.partial$/);
  assert.equal(task.destination, 'album/original.jpg');
  assert.equal(await recordCheckedImport(db, task.item, 'fingerprint'), true);
  sqlite.prepare("UPDATE operation_items SET state = 'publishing' WHERE id = ?").run(task.item);
  assert.equal(await finishFileImport(db, task.operation, task.item, 'committed'), true);
  assert.equal(await finishFileImport(db, task.operation, task.item, 'needs_recovery'), false);
  const row = sqlite.prepare('SELECT state, expected_fingerprint FROM operation_items WHERE id = ?').get(task.item);
  assert.equal(row.state, 'committed');
  assert.equal(row.expected_fingerprint, 'fingerprint');
});

test('preserves a specific import failure in the journal until recovery succeeds', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`INSERT INTO roots (id, locator, provider, label, access_state, created_at)
               VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);`);
  const task = await startFileImport(db, 'root', [], 'source.jpg', 'token');
  await recordCheckedImport(db, task.item, 'fingerprint');
  await finishFileImport(db, task.operation, task.item, 'needs_recovery', 'verification_failed');
  let row = sqlite.prepare('SELECT state, error_code FROM operation_items WHERE id = ?').get(task.item);
  assert.equal(row.state, 'needs_recovery');
  assert.equal(row.error_code, 'verification_failed');
  sqlite.prepare("UPDATE operation_items SET state = 'publishing', verified = 1 WHERE id = ?").run(task.item);
  await finishFileImport(db, task.operation, task.item, 'committed');
  row = sqlite.prepare('SELECT state, error_code FROM operation_items WHERE id = ?').get(task.item);
  assert.equal(row.state, 'committed');
  assert.equal(row.error_code, null);
});

test('retiring an imported archive preserves its identity and original location in the journal', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
    VALUES ('archive', 'root', 'archive', 'a.zip', 'a.zip', 'fp', 1, 'active', 1);
  `);
  const ids = { operation: 'retire', item: 'step' };
  const source = 'a.zip';
  const destination = '.owned-trash/step-a.zip';
  await recordMovePlan(db, {
    id: ids.operation, kind: 'archive_retire', rootId: 'root', now: 1,
    items: [{ id: ids.item, itemId: 'archive', source, destination, fingerprint: 'fp' }],
  });
  let actual = source;
  const files = {
    trashUptimeMs: () => 12345,
    observeFile: async (_scope, path) => path === actual
      ? { state: 'present', fingerprint: 'fp' } : { state: 'absent' },
    moveExclusive: async (_scope, request) => {
      assert.equal(request.source, source);
      assert.equal(request.destination, destination);
      actual = destination;
    },
  };
  assert.equal(await runFileMove(db, ids, files), 'committed');
  assert.equal(sqlite.prepare("SELECT state FROM items WHERE id = 'archive'").get().state, 'trashed');
  const clock = sqlite.prepare('SELECT deleted_at, observed_wall_ms, observed_uptime_ms FROM trash WHERE id = ?').get(ids.item);
  assert.equal(clock.observed_wall_ms, clock.deleted_at);
  assert.equal(clock.observed_uptime_ms, 12345);
  const kept = sqlite.prepare('SELECT item_id, source_locator, destination_locator FROM operation_items WHERE id = ?').get(ids.item);
  assert.deepEqual({ ...kept }, { item_id: 'archive', source_locator: source, destination_locator: destination });
});

test('adopts committed phase 5 retirements without classifying unfinished moves as trash', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    DROP TRIGGER snapshot_item_insert;
    DROP TRIGGER snapshot_item_delete;
    DROP TRIGGER snapshot_item_update;
    DROP TRIGGER snapshot_root_access;
    DROP TABLE directory_snapshots;
    DROP TABLE trash_members;
    DROP TABLE trash;
    ALTER TABLE items DROP COLUMN display_name;
    PRAGMA user_version = 4;
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'fixture', 'local', 'Fixture', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, provider_id, added_at, state, scan_generation)
    VALUES ('held', 'root', 'archive', 'a.zip', 'a.zip', 'fp1', 1, 'trashed', 1),
           ('pending', 'root', 'archive', 'b.zip', 'b.zip', 'fp2', 1, 'active', 1);
    INSERT INTO operations (id, kind, root_id, state, created_at, updated_at)
    VALUES ('job', 'archive_retire', 'root', 'running', 10, 20);
    INSERT INTO operation_items (id, operation_id, "order", item_id, source_locator,
         destination_locator, expected_fingerprint, verified, state)
    VALUES ('one', 'job', 1, 'held', 'a.zip', '.trash/a.zip', 'fp1', 1, 'committed'),
           ('two', 'job', 2, 'pending', 'b.zip', '.trash/b.zip', 'fp2', 0, 'running');
  `);
  await migrate(db);
  await migrate(db);
  const records = sqlite.prepare('SELECT item_id, deleted_at, expires_at FROM trash').all();
  assert.deepEqual(records.map((row) => ({ ...row })), [{ item_id: 'held', deleted_at: 20, expires_at: 604800020 }]);
});

test('removes finished trash metadata atomically without deleting restored items or other entries', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'root', 'local', 'Root', 'accessible', 1), ('other', 'other', 'local', 'Other', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES ('restored-item', 'root', 'photo', 'a', 'a', 1, 'active', 1),
           ('pending-item', 'root', 'photo', 'b', 'b', 1, 'trashed', 1);
    INSERT INTO trash (id, root_id, item_id, original_locator, trash_locator, fingerprint, deleted_at, expires_at, state)
    VALUES ('restore', 'root', 'restored-item', 'a', 'trash/a', 'a', 1, 604800001, 'restoring'),
           ('purge', 'root', 'pending-item', 'b', 'trash/b', 'b', 1, 604800001, 'purge_pending');
    INSERT INTO trash_members VALUES ('restore', 'restored-item', 'active'), ('purge', 'pending-item', 'active');
  `);
  await assert.rejects(db.withExclusiveTransactionAsync(async (tx) => {
    await removeFinishedTrashRecord(tx, 'root', 'restore', 'restoring');
    throw new Error('simulated commit failure');
  }), /simulated commit failure/);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM trash_members').get().n, 2);
  await assert.rejects(db.withExclusiveTransactionAsync((tx) => removeFinishedTrashRecord(tx, 'other', 'restore', 'restoring')), /changed/);
  await assert.rejects(db.withExclusiveTransactionAsync((tx) => removeFinishedTrashRecord(tx, 'root', 'purge', 'restoring')), /changed/);
  await db.withExclusiveTransactionAsync((tx) => removeFinishedTrashRecord(tx, 'root', 'restore', 'restoring'));
  await db.withExclusiveTransactionAsync((tx) => removeFinishedTrashRecord(tx, 'root', 'purge', 'purge_pending'));
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM trash').get().n, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM trash_members').get().n, 0);
  assert.equal(sqlite.prepare("SELECT state FROM items WHERE id = 'restored-item'").get().state, 'active');
});

test('cleans legacy finished trash on upgrade and preserves pending and held records', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  sqlite.exec(`
    DROP TRIGGER snapshot_item_insert;
    DROP TRIGGER snapshot_item_delete;
    DROP TRIGGER snapshot_item_update;
    DROP TRIGGER snapshot_root_access;
    DROP TABLE directory_snapshots;
    ALTER TABLE items DROP COLUMN display_name;
    PRAGMA user_version = 5;
    INSERT INTO roots (id, locator, provider, label, access_state, created_at)
    VALUES ('root', 'root', 'local', 'Root', 'accessible', 1);
    INSERT INTO items (id, root_id, kind, name, relative_path, added_at, state, scan_generation)
    VALUES ('active', 'root', 'photo', 'a', 'a', 1, 'active', 1),
           ('held', 'root', 'photo', 'b', 'b', 1, 'trashed', 1);
    INSERT INTO trash (id, root_id, item_id, original_locator, trash_locator, fingerprint, deleted_at, expires_at, state)
    VALUES ('restored', 'root', 'active', 'a', 'trash/a', 'a', 1, 604800001, 'restored'),
           ('purged', 'root', NULL, 'c', 'trash/c', 'c', 1, 604800001, 'purged'),
           ('held', 'root', 'held', 'b', 'trash/b', 'b', 1, 604800001, 'held');
    INSERT INTO trash_members VALUES ('restored', 'active', 'active'), ('held', 'held', 'active');
  `);
  await migrate(db);
  assert.deepEqual(sqlite.prepare('SELECT id FROM trash ORDER BY id').all().map((row) => row.id), ['held']);
  assert.deepEqual(sqlite.prepare('SELECT trash_id FROM trash_members').all().map((row) => row.trash_id), ['held']);
  assert.equal(sqlite.prepare("SELECT state FROM items WHERE id = 'active'").get().state, 'active');
});

for (const foreignKeys of [true, false]) {
  test(`purges only the selected index and its references with foreign keys ${foreignKeys ? 'on' : 'off'}`, async (t) => {
    const { db, sqlite } = openFixture(t);
    await migrate(db);
    sqlite.exec(`
      PRAGMA foreign_keys = ${foreignKeys ? 'ON' : 'OFF'};
      INSERT INTO roots (id, locator, provider, label, access_state, created_at)
      VALUES ('root', 'root', 'local', 'Root', 'accessible', 1);
      INSERT INTO items (id, root_id, parent_id, kind, name, relative_path, added_at, state, scan_generation)
      VALUES ('folder', 'root', NULL, 'folder', 'folder', 'folder', 1, 'trashed', 1),
             ('child', 'root', 'folder', 'photo', 'child', 'folder/child', 1, 'trashed', 1),
             ('separate', 'root', 'folder', 'photo', 'separate', 'folder/separate', 1, 'trashed', 1),
             ('album', 'root', NULL, 'folder', 'album', 'album', 1, 'active', 1);
      INSERT INTO trash (id, root_id, item_id, original_locator, trash_locator, fingerprint, deleted_at, expires_at, state)
      VALUES ('purge', 'root', 'folder', 'folder', 'trash/folder', 'f', 1, 604800001, 'purge_pending'),
             ('keep', 'root', 'separate', 'folder/separate', 'trash/separate', 's', 1, 604800001, 'held');
      INSERT INTO trash_members VALUES ('purge', 'folder', 'active'), ('purge', 'child', 'active'), ('keep', 'separate', 'active');
      INSERT INTO favorites VALUES ('child', 1);
      INSERT INTO playback_histories VALUES ('child', 1, NULL, 1, 0);
      INSERT INTO thumbnails VALUES ('child', 'r', 'v', 'key', 1, 1);
      INSERT INTO covers (owner_id, source_id, mode) VALUES ('album', 'child', 'manual'), ('child', NULL, 'auto');
      INSERT INTO operations (id, kind, root_id, state, created_at, updated_at) VALUES ('op', 'trash', 'root', 'committed', 1, 1);
      INSERT INTO operation_items (id, operation_id, "order", item_id, source_locator, destination_locator, state)
      VALUES ('step', 'op', 1, 'child', 'folder/child', 'trash/child', 'committed');
    `);
    await db.withExclusiveTransactionAsync(async (tx) => {
      await removePurgedIndexItems(tx, 'purge');
      await removeFinishedTrashRecord(tx, 'root', 'purge', 'purge_pending');
    });
    assert.deepEqual(sqlite.prepare('SELECT id FROM items ORDER BY id').all().map((row) => row.id), ['album', 'separate']);
    assert.equal(sqlite.prepare("SELECT parent_id FROM items WHERE id = 'separate'").get().parent_id, null);
    assert.equal(sqlite.prepare("SELECT source_id FROM covers WHERE owner_id = 'album'").get().source_id, null);
    assert.equal(sqlite.prepare("SELECT item_id FROM operation_items WHERE id = 'step'").get().item_id, null);
    for (const table of ['favorites', 'playback_histories', 'thumbnails']) {
      assert.equal(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0);
    }
    assert.deepEqual(sqlite.prepare('SELECT id FROM trash').all().map((row) => row.id), ['keep']);
    assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  });
}

test('commits root registration with the directory index and rolls both back on failure', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  const photo = { name: 'a.jpg', kind: 'photo', stableIdentity: 'a' };
  const listing = { rootId: 'root', label: 'Original', entries: [photo] };
  assert.equal(await recordDirectoryListing(db, listing, []), true);
  assert.equal(await recordDirectoryListing(db, { ...listing, label: 'Invalid', entries: [photo, photo] }, []), false);
  assert.equal(sqlite.prepare("SELECT label FROM roots WHERE id = 'root'").get().label, 'Original');
  assert.equal(await recordDirectoryListing(db, { ...listing, rootId: 'missing' }, ['absent']), false);
  assert.equal(sqlite.prepare("SELECT id FROM roots WHERE id = 'missing'").get(), undefined);
  sqlite.exec(`CREATE TRIGGER fail_index BEFORE INSERT ON items WHEN NEW.name = 'fail.jpg'
    BEGIN SELECT RAISE(ABORT, 'index failed'); END;`);
  await assert.rejects(recordDirectoryListing(db, { ...listing, label: 'Failed', entries: [
    photo, { name: 'fail.jpg', kind: 'photo', stableIdentity: 'fail' },
  ] }, []), /index failed/);
  assert.equal(sqlite.prepare("SELECT label FROM roots WHERE id = 'root'").get().label, 'Original');
  assert.deepEqual(sqlite.prepare('SELECT name FROM items ORDER BY name').all().map((row) => row.name), ['a.jpg']);
});
