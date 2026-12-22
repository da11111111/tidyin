import { reportDiagnostic, reportException } from './diagnostics.ts';
import type { StageFailure } from './operationFailures';
import type { SQLiteDatabase } from 'expo-sqlite';

import { archiveLeafName } from './archiveEntries';
import { finishFileImport, recordCheckedImport, startFileImport } from './importJournal';
import { discardAbandonedImport, publishImport } from './importRecovery';
import { currentIdentity } from './fileIdentity.ts';
import {
  discardStagedImport, moveExclusive, observeFile, sameImportedBytes, stageImport, stageRarExtraction, stageZip, stageZipExtraction,
  type PickedFile, type RarInput, type ZipInput,
} from './rootFiles';

export type ImportedCopy = { path: string; identity: string; bytes: number; token: string; digest: string };

export async function reconcileImports(db: SQLiteDatabase, rootId: string) {
  const rows = await db.getAllAsync<{ operation: string; item: string; state: string; staged: string; destination: string; fingerprint: string }>(
    `SELECT op.id AS operation, it.id AS item, it.state, it.temporary_locator AS staged,
            it.destination_locator AS destination, it.expected_fingerprint AS fingerprint
     FROM operations AS op JOIN operation_items AS it ON it.operation_id = op.id
     WHERE op.root_id = ? AND op.kind IN ('import', 'create_zip', 'extract_zip', 'extract_rar') AND it.state IN ('publishing', 'needs_recovery')
       AND it.expected_fingerprint IS NOT NULL;`, rootId,
  );
  for (const row of rows) {
    // Only an operation that gave up: one still publishing may be running right now.
    if (row.state === 'needs_recovery') {
      // SMB may have renumbered the staged copy since it was recorded.
      const fingerprint = await currentIdentity(row.fingerprint, () => observeFile(rootId, row.staged));
      if (await discardAbandonedImport({
        inspect: (path) => observeFile(rootId, path),
        discard: (address) => discardStagedImport(rootId, address.staged, address.fingerprint),
        close: () => finishFileImport(db, row.operation, row.item, 'failed', 'unavailable'),
      }, { ...row, fingerprint })) continue;
      reportDiagnostic('importRecovery', 'kept');
    }
    await publishImport({
      inspect: (path) => observeFile(rootId, path),
      markPublishing: async () => false,
      publish: async () => {},
      commit: () => finishFileImport(db, row.operation, row.item, 'committed'),
    }, row, false);
  }
}

export async function importPickedFile(
  db: SQLiteDatabase, rootId: string, folder: readonly string[], picked: PickedFile, signal: AbortSignal,
  batch: ImportedCopy[],
) {
  return saveStagedFile(db, rootId, folder, picked.name, picked.id, signal, {
    kind: 'import', stage: (path) => stageImport(rootId, picked.id, path), batch,
  });
}

export function createZipFile(
  db: SQLiteDatabase, rootId: string, folder: readonly string[], name: string,
  inputs: readonly ZipInput[], signal: AbortSignal,
) {
  return saveStagedFile(db, rootId, folder, name, 'zip', signal, {
    kind: 'create_zip', stage: (path) => stageZip(rootId, path, inputs),
  });
}

export function extractZipFile(
  db: SQLiteDatabase, rootId: string, folder: readonly string[], name: string,
  source: string, identity: string, signal: AbortSignal, retainCopy = true,
) {
  return saveStagedFile(db, rootId, folder, name, source, signal, {
    kind: 'extract_zip', stage: (path) => stageZipExtraction(rootId, source, identity, path, retainCopy),
  });
}

export function extractRarFiles(
  db: SQLiteDatabase, rootId: string, folder: readonly string[], name: string,
  inputs: readonly RarInput[], signal: AbortSignal, onMissing: (names: string[]) => void,
) {
  if (!inputs.length) return Promise.resolve('failed' as const);
  return saveStagedFile(db, rootId, folder, name, inputs[0].path, signal, {
    kind: 'extract_rar', stage: (path) => stageRarExtraction(rootId, inputs, path), onMissing,
  });
}

async function saveStagedFile(
  db: SQLiteDatabase, rootId: string, folder: readonly string[], name: string, token: string, signal: AbortSignal,
  operation: { kind: Parameters<typeof startFileImport>[5]; stage: (path: string) => ReturnType<typeof stageImport>;
    batch?: ImportedCopy[]; onMissing?: (names: string[]) => void },
) {
  if (signal.aborted) return 'cancelled';
  if (!archiveLeafName(name)) return 'failed';
  let target: Awaited<ReturnType<typeof observeFile>>;
  try { target = await observeFile(rootId, [...folder, name].join('/')); }
  catch (error) { reportException('importFiles', 'inspect', error); return 'unavailable'; }
  if (target.state !== 'absent') return target.state === 'present' ? 'skipped' : 'failed';
  let task: Awaited<ReturnType<typeof startFileImport>>;
  try { task = await startFileImport(db, rootId, folder, name, token, operation.kind); }
  catch (error) { reportException('importFiles', 'journalStart', error); return 'unavailable'; }
  if (!task) return 'failed';
  const finish = (state: Parameters<typeof finishFileImport>[3], failure?: StageFailure | 'missing') =>
    finishFileImport(db, task.operation, task.item, state, failure);
  let stage = 'stage';
  try {
    if (signal.aborted) { await finish('cancelled'); return 'cancelled'; }
    const staged = await operation.stage(task.staged);
    if (staged.status !== 'verified') {
      if (staged.status === 'missing') operation.onMissing?.(staged.names);
      const evidence = await observeFile(rootId, task.staged);
      const failure = staged.status === 'cancelled' ? undefined : staged.status;
      if (evidence.state !== 'absent') { await finish('needs_recovery', failure); return 'pending'; }
      await finish(staged.status === 'cancelled' ? 'cancelled' : 'failed', failure);
      return staged.status;
    }
    stage = 'verify';
    if (!await recordCheckedImport(db, task.item, staged.fingerprint)) {
      await finish('needs_recovery', 'verification_failed');
      return 'pending';
    }
    const discard = async (reason: 'cancelled' | 'duplicate') => {
      if (!await discardStagedImport(rootId, task.staged, staged.fingerprint)) {
        await finish('needs_recovery');
        return 'pending' as const;
      }
      await finish(reason === 'duplicate' ? 'skipped' : 'cancelled');
      return reason;
    };
    const indexed = operation.batch ? await db.getAllAsync<{ path: string; identity: string }>(
      `SELECT relative_path AS path, provider_id AS identity FROM items
       WHERE root_id = ? AND state = 'active' AND kind <> 'folder' AND size_bytes = ? AND provider_id IS NOT NULL;`,
      rootId, staged.bytes,
    ) : [];
    for (const candidate of [...(operation.batch ?? []).filter(({ bytes }) => bytes === staged.bytes), ...indexed]) {
      if (signal.aborted) return await discard('cancelled');
      if (await sameImportedBytes(rootId, task.staged, staged.fingerprint, candidate.path, candidate.identity)) {
        return await discard('duplicate');
      }
    }
    if (signal.aborted) return await discard('cancelled');
    stage = 'publish';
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
      commit: () => finish('committed'),
    }, { ...task, fingerprint: staged.fingerprint }, true);
    if (result === 'committed') {
      operation.batch?.push({ path: task.destination, identity: staged.fingerprint, bytes: staged.bytes,
        token, digest: staged.sha256 });
      return result;
    }
    await finish('needs_recovery', 'unavailable');
    return 'pending';
  } catch (error) {
    reportException('importFiles', stage, error);
    try { await finish('needs_recovery', 'unavailable'); }
    catch (journalError) { reportException('importFiles', 'journalRecovery', journalError); }
    return 'pending';
  }
}
