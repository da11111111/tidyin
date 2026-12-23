import { directoryBackgroundRefresh } from './directoryBackgroundRefresh';
import { reportException } from './diagnostics';
import type { FileActionContext } from './fileActionContext';
import { readAndIndex } from './libraryRefresh';

type RefreshContext = Pick<FileActionContext, 'setListing' | 'setIndexed' | 'onRefreshed' | 'setRecoveryPending'>;

/** Puts a freshly read folder on the screen. */
export function showRefreshed(
  { setListing, setIndexed, onRefreshed, setRecoveryPending }: RefreshContext,
  refreshed: Awaited<ReturnType<typeof readAndIndex>>,
) {
  setListing(refreshed.listing);
  setIndexed(refreshed.indexed);
  onRefreshed(refreshed);
  setRecoveryPending(refreshed.recoveryPending);
}

type OperationContext = RefreshContext & Pick<FileActionContext,
  'db' | 'text' | 'path' | 'inFlight' | 'setLoading' | 'setNotice' | 'setMoving' | 'setSelected' | 'setIndexed' | 'setLeavingPaths'>;

/** Runs one change to the files at a time, then shows what became of the folder. */
export function useFileOperation(context: OperationContext) {
  const { db, text, path, inFlight: inFlightRef, setLoading, setNotice, setMoving, setSelected, setIndexed, setLeavingPaths } = context;

  function runOperation(
    perform: () => Promise<'committed' | 'partial' | 'blocked' | 'pending' | 'handled'>,
    blockedNotice = text.renameBlocked, pendingNotice = text.renamePending,
  ) {
    if (inFlightRef.current) return;
    directoryBackgroundRefresh.cancel();
    inFlightRef.current = true;
    setLoading(true);
    setNotice('');
    void (async () => {
      try {
        const result = await perform();
        if (result === 'blocked') setNotice(blockedNotice);
        if (result === 'pending') {
          if (pendingNotice) setNotice(pendingNotice);
          setMoving(null);
          setIndexed(false);
        }
        if (result === 'partial') setNotice(text.skippedMove);
        if (result === 'committed' || result === 'partial') {
          setMoving(null);
          setSelected(null);
          const refreshed = await readAndIndex(db, path);
          showRefreshed(context, refreshed);
        }
      } catch (error) { reportException('index', 'moveOrRename', error);
        setNotice(text.renamePending);
        setIndexed(false);
        setMoving(null);
      } finally {
        setLeavingPaths(null);
        inFlightRef.current = false;
        setLoading(false);
      }
    })();
  }

  return runOperation;
}
export type RunOperation = ReturnType<typeof useFileOperation>;
