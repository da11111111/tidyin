import { useRef } from 'react';

import { directoryBackgroundRefresh } from './directoryBackgroundRefresh';
import { reportException } from './diagnostics';
import type { FileActionContext } from './fileActionContext';
import { fileQueue } from './fileQueue';
import { readAndIndex } from './libraryRefresh';
import { smbWriteDenied } from './rootFiles';

type OperationContext = Pick<FileActionContext, 'db' | 'text' | 'setListing' | 'setIndexed' | 'onRefreshed' | 'setRecoveryPending'
  | 'setNotice' | 'setSelected' | 'setPendingChanges' | 'changedFolders' | 'isShown'>;

type Outcome = 'committed' | 'partial' | 'blocked' | 'pending' | 'handled';
type Operation = {
  kind: Parameters<typeof fileQueue.run>[0];
  rootId: string;
  /** The folders whose contents change. */
  folders: readonly (readonly string[])[];
  /** Gone from the screen from now on: deleted or moved. */
  leaving?: readonly string[];
  /** Shown under its new name from now on. */
  renaming?: { path: string; name: string };
  /** Being read, so nothing else may be done to them. */
  held?: readonly string[];
  perform: () => Promise<Outcome>;
  /** After the list on screen is right. */
  shown?: (outcome: Outcome) => void;
  blockedNotice?: string;
  pendingNotice?: string;
  partialNotice?: string;
};

/** Changes to the files. The screen shows the result at once and stays free; the work is done in the
 * queue, one after another. What could not be done comes back to the list, with the reason. */
export function useFileOperation(context: OperationContext) {
  const { db, text, setListing, setIndexed, onRefreshed, setRecoveryPending, setNotice, setSelected, setPendingChanges,
    changedFolders, isShown } = context;
  const pending = useRef<readonly Operation[]>([]);

  function show(operations: readonly Operation[]) {
    pending.current = operations;
    const leaving = operations.flatMap((operation) => operation.leaving ?? []);
    const renaming = operations.flatMap(({ renaming }) => renaming ? [[renaming.path, renaming.name] as const] : []);
    const held = operations.flatMap((operation) => operation.held ?? []);
    setPendingChanges({ leaving: leaving.length ? new Set(leaving) : null, renaming: renaming.length ? new Map(renaming) : null,
      held: held.length ? new Set(held) : null });
  }

  /** The saved lists already have the change, so only what else is new is asked of the device. */
  async function refresh({ rootId, folders, leaving = [], renaming }: Operation) {
    // One that began before the change would put the old list back.
    directoryBackgroundRefresh.cancel();
    const path = changedFolders(folders, renaming ? [renaming.path] : leaving);
    if (!path) return;
    try {
      const refreshed = await readAndIndex(db, path, rootId, { changesOnly: true });
      if (!isShown(path)) return;
      setListing(refreshed.listing);
      setIndexed(refreshed.indexed);
      onRefreshed(refreshed, path);
      setRecoveryPending(refreshed.recoveryPending);
    } catch (error) {
      reportException('index', 'refreshAfterChange', error);
      if (!isShown(path)) return;
      setIndexed(false);
      setNotice(text.folderUnavailable);
    }
  }

  return function runOperation(operation: Operation) {
    const { blockedNotice = text.renameBlocked, pendingNotice = text.renamePending,
      partialNotice = text.skippedMove } = operation;
    setNotice('');
    setSelected(null);
    show([...pending.current, operation]);
    return fileQueue.run(operation.kind, async () => {
      let outcome: Outcome = 'pending';
      try {
        outcome = await operation.perform();
      } catch (error) { reportException('index', 'fileOperation', error); }
      if (outcome === 'blocked') setNotice(blockedNotice);
      if (outcome === 'pending' && pendingNotice) setNotice(pendingNotice);
      if (outcome === 'partial') setNotice(partialNotice);
      // The server's refusal says more than which change it was.
      if (outcome !== 'committed' && outcome !== 'handled' && smbWriteDenied(operation.rootId)) setNotice(text.smbWriteDenied);
      // What became of an unfinished one is settled by reading the folder again.
      if (outcome === 'committed' || outcome === 'partial' || outcome === 'pending') await refresh(operation);
      operation.shown?.(outcome);
      show(pending.current.filter((other) => other !== operation));
    });
  };
}
export type RunOperation = ReturnType<typeof useFileOperation>;
