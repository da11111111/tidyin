import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { hasPendingRecovery } from '../src/pendingRecovery.ts';

function database(kind, state, fingerprint = 'f') {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE operations (id TEXT, root_id TEXT, kind TEXT);
    CREATE TABLE operation_items (operation_id TEXT, state TEXT, expected_fingerprint TEXT)`);
  sqlite.prepare('INSERT INTO operations VALUES (?, ?, ?)').run('o', 'r', kind);
  sqlite.prepare('INSERT INTO operation_items VALUES (?, ?, ?)').run('o', state, fingerprint);
  return { getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args) ?? null };
}

test('an import given up on does not stop the background scan, but is still recovered in the foreground', async () => {
  for (const kind of ['import', 'create_zip', 'extract_zip', 'extract_rar']) {
    const db = database(kind, 'needs_recovery');
    assert.equal(await hasPendingRecovery(db, 'r'), true, kind);
    assert.equal(await hasPendingRecovery(db, 'r', { background: true }), false, kind);
  }
});

test('the background scan still waits for work that can change files', async () => {
  for (const [kind, state] of [['import', 'publishing'], ['trash', 'running'],
    ['archive_retire', 'source_removed'], ['trash_restore', 'planned']]) {
    assert.equal(await hasPendingRecovery(database(kind, state), 'r', { background: true }), true, kind);
  }
  // A move given up on is checked again in the foreground, and holds back only its own files.
  for (const kind of ['move', 'archive_retire', 'trash', 'trash_restore']) {
    assert.equal(await hasPendingRecovery(database(kind, 'needs_recovery'), 'r'), true, kind);
    assert.equal(await hasPendingRecovery(database(kind, 'needs_recovery'), 'r', { background: true }), false, kind);
  }
  assert.equal(await hasPendingRecovery(database('move', 'committed'), 'r'), false);
  assert.equal(await hasPendingRecovery(database('import', 'publishing'), 'other'), false);
});
