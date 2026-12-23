import type { FileActionContext } from './fileActionContext';
import type { TaskStatus } from './statusSummary';
import { useArchiveActions } from './useArchiveActions';
import { useEntryChangeActions } from './useEntryChangeActions';
import { useFileOperation } from './useFileOperation';
import { useImportActions } from './useImportActions';
import { useExpiringSuccess, useTaskOutcome } from './useTaskOutcome';
import { useTrashActions } from './useTrashActions';

/** Everything the library screen can do to files, and the status of the running task. */
export function useLibraryFileActions(context: FileActionContext) {
  const { text } = context;
  const outcomes = useTaskOutcome();
  const runOperation = useFileOperation(context);
  const { importFiles, requestSourceDeletion, cancelRunningImport, resetImport, importProgress, retryImport, keepSource } =
    useImportActions(context, outcomes, runOperation);
  const { requestZip, requestExtract, loadMoreMissing, cancelRunningArchive, resetArchive, zipProgress, missingNames, moreMissing } =
    useArchiveActions(context, outcomes, runOperation);
  const trash = useTrashActions(context, runOperation);
  const changes = useEntryChangeActions(context, runOperation);
  useExpiringSuccess(outcomes, keepSource.length > 0);
  const { outcome, clearOutcome } = outcomes;

  function resetTask() {
    clearOutcome();
    resetArchive();
    resetImport();
  }

  const cancel = (stop: () => void) => [{ label: text.cancel, onPress: stop }];
  const task: TaskStatus | undefined = importProgress ? {
    kind: 'running', label: text.taskImporting, title: text.taskImporting, percent: importProgress.percent,
    detail: text.importProgress(importProgress.file, importProgress.count, importProgress.percent),
    actions: cancel(cancelRunningImport),
  } : zipProgress ? {
    kind: 'running', percent: zipProgress.percent,
    label: zipProgress.mode === 'compress' ? text.taskCompressing : text.taskExtracting,
    title: zipProgress.mode === 'compress' ? text.taskCompressing : text.taskExtracting,
    detail: (zipProgress.mode === 'compress' ? text.compressProgress : text.extractProgress)(zipProgress.percent),
    actions: cancel(cancelRunningArchive),
  } : outcome?.kind === 'done' ? {
    kind: 'done', title: outcome.title,
    actions: keepSource.length ? [{ label: text.removeOriginal, onPress: requestSourceDeletion },
      { label: text.close, onPress: resetTask }] : [],
  } : outcome && {
    kind: 'failed', failure: {
      key: 'task', title: outcome.title, dismiss: resetTask,
      detail: [outcome.detail, ...missingNames].filter(Boolean).join('\n'),
      actions: [
        ...(moreMissing ? [{ label: text.more, onPress: loadMoreMissing }] : []),
        ...(retryImport.length ? [{ label: text.tryAgain, primary: true,
          onPress: () => { void importFiles(async () => retryImport, true); } }] : []),
        ...(keepSource.length ? [{ label: text.removeOriginal, onPress: requestSourceDeletion }] : []),
      ],
    },
  };

  return { task, resetTask, importFiles, requestZip, requestExtract, ...trash, ...changes };
}
