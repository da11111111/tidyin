import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { migrate, readTheme, saveTheme } from '../src/database.ts';

function openFixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql, ...parameters) => sqlite.prepare(sql).get(...parameters),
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
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 2);
  assert.equal(sqlite.prepare('PRAGMA foreign_keys;').get().foreign_keys, 1);
  assert.equal(sqlite.prepare('SELECT value_json FROM settings WHERE key = ?').get('theme').value_json, '"dark"');
});

test('leaves a future schema version unchanged', async (t) => {
  const { db, sqlite } = openFixture(t);
  sqlite.exec('PRAGMA user_version = 3;');
  await assert.rejects(migrate(db), /Unsupported tidyin database version/);
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 3);
  assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'settings'").get(), undefined);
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
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('roots', 'items', 'operations', 'operation_items')").get().count, 4);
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

test('falls back for malformed or unknown stored theme values', async (t) => {
  const { db, sqlite } = openFixture(t);
  await migrate(db);
  await saveTheme(db, 'dark');
  for (const value of ['{', '"ultraviolet"', 'null']) {
    sqlite.prepare("UPDATE settings SET value_json = ? WHERE key = 'theme'").run(value);
    assert.equal(await readTheme(db), 'system');
  }
});
