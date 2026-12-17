import type { SQLiteDatabase } from 'expo-sqlite';

import { archiveLeafName } from './archiveEntries.ts';
import type { StageFailure } from './operationFailures.ts';

export async function startFileImport(
  db: SQLiteDatabase, rootId: string, folder: readonly string[], name: string, sourceToken: string,
  kind: 'import' | 'create_zip' | 'extract_zip' | 'extract_rar' = 'import',
) {
  if (!archiveLeafName(name) || !folder.every(archiveLeafName) || !sourceToken) return null;
  const ids = await db.getFirstAsync<{ operation: string; item: string }>(
    'SELECT lower(hex(randomblob(16))) AS operation, lower(hex(randomblob(16))) AS item;',
  );
  if (!ids) throw new Error('Import identifier unavailable');
  const destination = [...folder, name].join('/');
  const staged = [...folder, `.tidyin-import-${ids.item}.partial`].join('/');
  const now = Date.now();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const root = await tx.getFirstAsync("SELECT id FROM roots WHERE id = ? AND access_state = 'accessible';", rootId);
    if (!root) throw new Error('The selected root is unavailable');
    await tx.runAsync(
      "INSERT INTO operations (id, root_id, kind, state, created_at, updated_at) VALUES (?, ?, ?, 'running', ?, ?);",
      ids.operation, rootId, kind, now, now,
    );
    await tx.runAsync(
      `INSERT INTO operation_items (id, operation_id, "order", source_locator, destination_locator, temporary_locator, state)
       VALUES (?, ?, 1, ?, ?, ?, 'running');`,
      ids.item, ids.operation, sourceToken, destination, staged,
    );
  });
  return { ...ids, destination, staged };
}

export async function recordCheckedImport(
  db: Pick<SQLiteDatabase, 'runAsync'>, id: string, fingerprint: string,
) {
  if (!fingerprint) return false;
  const result = await db.runAsync(
    `UPDATE operation_items SET expected_fingerprint = ?, state = 'destination_verified', verified = 1
     WHERE id = ? AND state = 'running'
       AND operation_id IN (SELECT id FROM operations WHERE kind IN ('import', 'create_zip', 'extract_zip', 'extract_rar') AND cancel_requested = 0);`,
    fingerprint, id,
  );
  return result.changes === 1;
}

export async function finishFileImport(db: SQLiteDatabase, operation: string, item: string,
  state: 'committed' | 'failed' | 'cancelled' | 'needs_recovery' | 'skipped', failure?: StageFailure | 'missing') {
  let finished = false;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const change = await tx.runAsync(
      `UPDATE operation_items SET state = ?, error_code = ? WHERE id = ? AND operation_id = ? AND state <> 'committed'
       AND (? <> 'committed' OR (verified = 1 AND state IN ('publishing', 'needs_recovery')));`,
      state, failure ?? null, item, operation, state,
    );
    if (change.changes !== 1) return;
    await tx.runAsync(
      "UPDATE operations SET state = ?, updated_at = ? WHERE id = ? AND kind IN ('import', 'create_zip', 'extract_zip', 'extract_rar') AND state <> 'committed';",
      state, Date.now(), operation,
    );
    finished = true;
  });
  return finished;
}
