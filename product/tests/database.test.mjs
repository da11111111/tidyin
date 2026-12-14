import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { migrate } from '../src/database.ts';

function openFixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const query = {
    execAsync: async (sql) => sqlite.exec(sql),
    getFirstAsync: async (sql) => sqlite.prepare(sql).get(),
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
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 1);
  assert.equal(sqlite.prepare('PRAGMA foreign_keys;').get().foreign_keys, 1);
  assert.equal(sqlite.prepare('SELECT value_json FROM settings WHERE key = ?').get('theme').value_json, '"dark"');
});

test('leaves a future schema version unchanged', async (t) => {
  const { db, sqlite } = openFixture(t);
  sqlite.exec('PRAGMA user_version = 2;');
  await assert.rejects(migrate(db), /Unsupported tidyin database version/);
  assert.equal(sqlite.prepare('PRAGMA user_version;').get().user_version, 2);
  assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'settings'").get(), undefined);
});
