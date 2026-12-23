import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { beginWork, endWork, updateWork } from './backgroundWork';
import { reportException } from './diagnostics';
import { directoryBackgroundRefresh } from './directoryBackgroundRefresh';
import type { FileActionContext } from './fileActionContext';
import { importPickedFile, type ImportedCopy } from './importFiles';
import { overallPercent } from './importPercent';
import { readAndIndex } from './libraryRefresh';
import { adTrigger } from './monetization';
import { canRetryImport, failureMessageKey } from './operationFailures';
import { cancelImport, pickImportFiles, releaseImportSources, removeImportedOriginal, watchImportProgress } from './rootFiles';
import { showRefreshed, type RunOperation } from './useFileOperation';
import type { TaskOutcome } from './useTaskOutcome';

type ImportContext = Pick<FileActionContext, 'db' | 'text' | 'path' | 'listing' | 'inFlight' | 'setLoading' | 'setNotice'
  | 'setListing' | 'setIndexed' | 'onRefreshed' | 'setRecoveryPending'>;

/** Adding photos and files, and deleting the originals they were copied from. */
export function useImportActions(context: ImportContext, outcomes: TaskOutcome, runOperation: RunOperation) {
  const { db, text, path, listing, inFlight: inFlightRef, setLoading, setNotice } = context;
  const { succeedTask, failTask, clearOutcome } = outcomes;
  const importJob = useRef<AbortController | null>(null);
  const backgroundId = useRef<string | null>(null);
  const [importProgress, setImportProgress] = useState<{ file: number; count: number; percent: number }>();
  const [retryImport, setRetryImport] = useState<Awaited<ReturnType<typeof pickImportFiles>>>([]);
  const [keepSource, setKeepSource] = useState<readonly ImportedCopy[]>([]);

  async function importFiles(pick: typeof pickImportFiles, retrying = false, fromFiles = false) {
    if (listing.status !== 'complete' || inFlightRef.current) return;
    directoryBackgroundRefresh.cancel();
    const rootId = listing.rootId;
    const controller = new AbortController();
    importJob.current = controller;
    inFlightRef.current = true;
    setLoading(true);
    setNotice('');
    clearOutcome();
    setRetryImport([]);
    setKeepSource([]);
    if (!retrying) releaseImportSources();
    let subscription: ReturnType<typeof watchImportProgress>;
    let success = false;
    let ad: Promise<void> = Promise.resolve();
    let failure: { title: string; detail: string } | undefined;
    let completed = false;
    let copiesToKeep: ImportedCopy[] = [];
    const retryable: Awaited<ReturnType<typeof pickImportFiles>> = [];
    try {
      const selectedFiles = await pick();
      if (selectedFiles.length) {
        backgroundId.current = await beginWork('import', text.importTitle, text.backgroundProcessing, controller);
        ad = adTrigger('import');
      }
      let saved = 0;
      let issues = 0;
      const reasons = new Set<NonNullable<ReturnType<typeof failureMessageKey>>>();
      const batch: ImportedCopy[] = [];
      for (const [index, file] of selectedFiles.entries()) {
        if (controller.signal.aborted) break;
        const progress = { file: index + 1, count: selectedFiles.length, percent: overallPercent(index, selectedFiles.length, 0) };
        setImportProgress(progress);
        subscription = watchImportProgress(({ id, copied, total }) => {
          if (id === file.id && total > 0) {
            setImportProgress({ ...progress, percent: overallPercent(index, selectedFiles.length, copied / total) });
            updateWork(backgroundId.current, (index + copied / total) / selectedFiles.length * 100);
          }
        });
        const result = await importPickedFile(db, rootId, path, file, controller.signal, batch);
        updateWork(backgroundId.current, (index + 1) / selectedFiles.length * 100);
        subscription?.remove();
        subscription = undefined;
        if (result === 'committed') saved++;
        else if (result !== 'cancelled' && result !== 'skipped') {
          issues++;
          const reason = failureMessageKey(result);
          if (reason) reasons.add(reason);
          if (canRetryImport(result)) retryable.push(file);
        }
      }
      if (selectedFiles.length) {
        const refreshed = await readAndIndex(db, path, rootId);
        showRefreshed(context, refreshed);
        completed = !controller.signal.aborted && issues === 0;
        if (issues) failure = {
          title: saved ? text.partialAddFailed(selectedFiles.length, issues) : text.addFailed,
          detail: [...reasons].map((key) => text[key]).join('\n'),
        };
      }
      if (fromFiles && !controller.signal.aborted && batch.length) copiesToKeep = batch;
      success = !controller.signal.aborted && issues === 0;
    } catch (error) { reportException('index', 'import', error);
      failure = { title: text.addFailed, detail: text.importError };
    } finally {
      await endWork(backgroundId.current, success);
      backgroundId.current = null;
      await ad;
      if (failure) failTask(failure.title, failure.detail);
      else if (completed) succeedTask(text.backgroundOrganized);
      if (copiesToKeep.length) setKeepSource(copiesToKeep);
      subscription?.remove();
      if (retryable.length && !controller.signal.aborted) setRetryImport(retryable);
      else if (!fromFiles || controller.signal.aborted) releaseImportSources();
      importJob.current = null;
      inFlightRef.current = false;
      setImportProgress(undefined);
      setLoading(false);
    }
  }

  function requestSourceDeletion() {
    if (listing.status !== 'complete' || !keepSource.length || inFlightRef.current) return;
    const rootId = listing.rootId;
    const verified = keepSource;
    Alert.alert(text.removeOriginal, text.confirmRemoveOriginal, [
      { text: text.cancel, style: 'cancel' },
      { text: text.removeOriginal, style: 'destructive', onPress: () => {
        runOperation(async () => {
          let removed = 0;
          for (const file of verified) {
            if (await removeImportedOriginal(rootId, file.token, file.path, file.identity, file.digest)) removed++;
          }
          setKeepSource([]);
          if (!retryImport.length) releaseImportSources();
          const result = text.originalRemovalResult(removed, verified.length);
          if (removed === verified.length) succeedTask(result);
          else failTask(text.attention, result);
          return 'handled';
        });
      } },
    ]);
  }

  function cancelRunningImport() {
    importJob.current?.abort();
    cancelImport();
  }

  function resetImport() {
    setRetryImport([]);
    setKeepSource([]);
    releaseImportSources();
  }

  return { importFiles, requestSourceDeletion, cancelRunningImport, resetImport, importProgress, retryImport, keepSource };
}
