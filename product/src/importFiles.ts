import { reportDiagnostic, reportException } from './diagnostics.ts';
import type { StageFailure } from './operationFailures';
import type { SQLiteDatabase } from 'expo-sqlite';

import { archiveLeafName } from './archiveEntries';
import { finishFileImport, recordCheckedImport, startFileImport } from './importJournal';
import { freeImportName } from './importName';
import { discardAbandonedImport, publishImport } from './importRecovery';
import { currentIdentity } from './fileIdentity.ts';
import { takeChangeTurn } from './fileTurns.ts';
import {
  discardStagedImport, moveExclusive, observeFile, stageImport, stageRarExtraction, stageZip, stageZipExtraction,
  type PickedFile, type RarInput, type ZipInput,
} from './rootFiles';

export type ImportedCopy = { path: string; identity: string; bytes: number; token: string; digest: string };

/** Imports being saved right now. */
const saving = new Set<string>();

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
    const abandoned = row.state === 'needs_recovery' || !saving.has(row.item);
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
    const result = await publishImport({
      inspect: (path) => observeFile(rootId, path),
      markPublishing: async () => false,
      publish: async () => {},
      commit: () => finishFileImport(db, row.operation, row.item, 'committed'),
    }, row, false);
    // With the staged copy gone there is nothing left to publish or delete: close the record,
    // leaving whatever is at the destination as it is.
    if (result === 'pending' && abandoned) {
      const staged = (await observeFile(rootId, row.staged)).state;
      const destination = (await observeFile(rootId, row.destination)).state;
      if (staged === 'absent' && destination !== 'unknown') {
        await finishFileImport(db, row.operation, row.item, 'failed', 'unavailable');
        reportDiagnostic('importRecovery', 'closedStale');
      } else reportDiagnostic('importRecovery', `open_${staged}_${destination}`.replace(/_(.)/g, (_, c: string) => c.toUpperCase()));
    }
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
  if (!archiveLeafName(name)) { reportDiagnostic('importFiles', 'refusedName'); return 'failed'; }
  const stateOf = async (leaf: string) => (await observeFile(rootId, [...folder, leaf].join('/'))).state;
  try {
    // An import never loses a file: a taken name gets a number. Archive results keep their name.
    if (operation.kind === 'import') {
      const free = await freeImportName(name, stateOf);
      if (!free) return 'failed';
      name = free;
    } else if (operation.kind === 'extract_zip' || operation.kind === 'extract_rar') {
      // The listing the folder name was chosen from may not show everything on disk.
      const free = await freeImportName(name, stateOf, true);
      if (!free) return 'failed';
      name = free;
    } else {
      const found = await stateOf(name);
      if (found !== 'absent') {
        reportDiagnostic('importFiles', found === 'present' ? 'destinationTaken' : 'destinationUnknown');
        return found === 'present' ? 'skipped' : 'failed';
      }
    }
  } catch (error) { reportException('importFiles', 'inspect', error); return 'unavailable'; }
  let task: Awaited<ReturnType<typeof startFileImport>>;
  try { task = await startFileImport(db, rootId, folder, name, token, operation.kind); }
  catch (error) { reportException('importFiles', 'journalStart', error); return 'unavailable'; }
  if (!task) { reportDiagnostic('importFiles', 'journalRefused'); return 'failed'; }
  const finish = (state: Parameters<typeof finishFileImport>[3], failure?: StageFailure | 'missing') =>
    finishFileImport(db, task.operation, task.item, state, failure);
  let stage = 'stage';
  saving.add(task.item);
  try {
    if (signal.aborted) { await finish('cancelled'); return 'cancelled'; }
    const staged = await operation.stage(task.staged);
    if (staged.status !== 'verified') {
      reportDiagnostic('importFiles', 'stage' + staged.status.replace(/[^A-Za-z0-9]/g, ''));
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
    if (signal.aborted) {
      if (!await discardStagedImport(rootId, task.staged, staged.fingerprint)) {
        await finish('needs_recovery');
        return 'pending';
      }
      await finish('cancelled');
      return 'cancelled';
    }
    stage = 'publish';
    const result = await takeChangeTurn(db, async () => {
      const published = await publishImport({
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
      if (published !== 'committed') await finish('needs_recovery', 'unavailable');
      return published;
    });
    if (result === 'committed') {
      operation.batch?.push({ path: task.destination, identity: staged.fingerprint, bytes: staged.bytes,
        token, digest: staged.sha256 });
      return result;
    }
    return 'pending';
  } catch (error) {
    reportException('importFiles', stage, error);
    try { await finish('needs_recovery', 'unavailable'); }
    catch (journalError) { reportException('importFiles', 'journalRecovery', journalError); }
    return 'pending';
  } finally {
    saving.delete(task.item);
  }
}
