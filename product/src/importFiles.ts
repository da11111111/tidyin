import type { SQLiteDatabase } from 'expo-sqlite';

import { archiveLeafName } from './archiveEntries';
import { finishFileImport, recordCheckedImport, startFileImport } from './importJournal';
import { publishImport } from './importRecovery';
import { moveExclusive, observeFile, stageImport, type PickedFile } from './rootFiles';

export async function reconcileImports(db: SQLiteDatabase, rootId: string) {
  const rows = await db.getAllAsync<{ operation: string; item: string; staged: string; destination: string; fingerprint: string }>(
    `SELECT op.id AS operation, it.id AS item, it.temporary_locator AS staged,
            it.destination_locator AS destination, it.expected_fingerprint AS fingerprint
     FROM operations AS op JOIN operation_items AS it ON it.operation_id = op.id
     WHERE op.root_id = ? AND op.kind = 'import' AND it.state IN ('publishing', 'needs_recovery')
       AND it.expected_fingerprint IS NOT NULL;`, rootId,
  );
  for (const row of rows) {
    await publishImport({
      inspect: (path) => observeFile(rootId, path),
      markPublishing: async () => false,
      publish: async () => {},
      commit: async () => { await finishFileImport(db, row.operation, row.item, 'committed'); return true; },
    }, row, false);
  }
}

export async function importPickedFile(
  db: SQLiteDatabase, rootId: string, folder: readonly string[], picked: PickedFile, signal: AbortSignal,
) {
  if (signal.aborted) return 'cancelled';
  if (!archiveLeafName(picked.name)) return 'failed';
  const target = await observeFile(rootId, [...folder, picked.name].join('/'));
  if (target.state !== 'absent') return target.state === 'present' ? 'skipped' : 'failed';
  const task = await startFileImport(db, rootId, folder, picked.name, picked.id);
  if (!task) return 'failed';
  const finish = (state: 'committed' | 'failed' | 'cancelled' | 'needs_recovery') =>
    finishFileImport(db, task.operation, task.item, state);
  try {
    if (signal.aborted) { await finish('cancelled'); return 'cancelled'; }
    const staged = await stageImport(rootId, picked.id, task.staged);
    if (staged.status !== 'verified') {
      const evidence = await observeFile(rootId, task.staged);
      if (evidence.state !== 'absent') { await finish('needs_recovery'); return 'pending'; }
      await finish(staged.status === 'cancelled' ? 'cancelled' : 'failed');
      return staged.status;
    }
    if (!await recordCheckedImport(db, task.item, staged.fingerprint)) return 'pending';
    const result = await publishImport({
      inspect: (path) => observeFile(rootId, path),
      markPublishing: async () => {
        if (signal.aborted) return false;
        const updated = await db.runAsync(
          "UPDATE operation_items SET state = 'publishing' WHERE id = ? AND state = 'destination_verified';",
          task.item,
        );
        return updated.changes === 1;
      },
      publish: (address) => moveExclusive(rootId, {
        destination: address.destination, source: address.staged, fingerprint: address.fingerprint,
      }),
      commit: async () => { await finish('committed'); return true; },
    }, { ...task, fingerprint: staged.fingerprint }, true);
    if (result === 'committed') return result;
    await finish('needs_recovery');
    return 'pending';
  } catch {
    await finish('needs_recovery');
    return 'pending';
  }
}
