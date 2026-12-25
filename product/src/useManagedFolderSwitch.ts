import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';

import { reportException } from './diagnostics.ts';
import { waitForFileQueue } from './fileQueue';
import type { OptimizationProgress } from './FolderOptimizationModal';
import { beginFolderSelectionMeasurement, cancelFolderSelectionMeasurement } from './folderSelectionPerformance';
import { adTrigger } from './monetization';
import { optimizeSelectedDirectory, reuseSelectedDirectory } from './optimizeSelectedDirectory';
import { activeRootId, FolderFailure, smbCancel, smbLastFailure, watchDirectoryProgress, type ConnectStep } from './rootFiles';
import { openFolder, pickFolder } from './selectFolder';
import { handoffPartialSelection } from './selectionListing';

/** Changing the managed folder from the settings screens, whichever way it is chosen. */
export function useManagedFolderSwitch() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [failure, setFailure] = useState<FolderFailure | null>(null);
  const [optimization, setOptimization] = useState<OptimizationProgress | null>(null);
  const [cancellable, setOptimizationCancellable] = useState(false);
  const selectingFolder = useRef(false);
  const connecting = useRef(false);
  const folderRequest = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => () => {
    folderRequest.current?.abort();
    folderRequest.current = null;
    selectingFolder.current = false;
  }, []));

  /** `share`: the choice itself talks to this server, so progress is shown from the start and can be
   * cancelled. `step` is left out when the connection is already open. */
  async function switchFolder(select: () => Promise<boolean>, share?: { server: string; step?: ConnectStep }) {
    if (selectingFolder.current) return;
    selectingFolder.current = true;
    setOptimizationCancellable(false);
    const request = new AbortController();
    folderRequest.current = request;
    setFailure(null);
    await waitForFileQueue((waiting) => {
      if (request.signal.aborted) return;
      setOptimizationCancellable(waiting);
      setOptimization(waiting ? {} : null);
    });
    if (request.signal.aborted) return;
    let selectionWaiting = true;
    const progress = watchDirectoryProgress((event) => {
      if (request.signal.aborted) return;
      if (event.stage === 'connect' && selectionWaiting) setOptimization({ step: event.step, server: share?.server });
      if (event.stage === 'select' && selectionWaiting) { beginFolderSelectionMeasurement(); setOptimization({}); }
      if (event.stage === 'read' && event.request === 'settings' && event.total !== undefined && event.completed !== undefined) {
        setOptimization({ completed: event.completed, total: event.total });
      }
    });
    connecting.current = !!share;
    if (share) { setOptimizationCancellable(true); setOptimization({ step: share.step, server: share.server }); }
    try {
      const choice = await pickFolder({ activeRoot: activeRootId, select },
        () => { selectionWaiting = false; connecting.current = false; });
      if (!choice) return;
      const { previous, root } = choice;
      if (!root) { cancelFolderSelectionMeasurement(); setFailure(new FolderFailure('access', '')); return; }
      if (request.signal.aborted) return;
      setOptimizationCancellable(true);
      setOptimization({});
      const { root: result, complete, returned } = await openFolder(previous, root, {
        reuse: (next) => reuseSelectedDirectory(db, next, request.signal),
        organize: (next) => optimizeSelectedDirectory(db, next, { progressId: 'settings', signal: request.signal, check: true }),
        advertise: () => adTrigger('organize'),
      });
      if (request.signal.aborted) return;
      if (result.listing.status !== 'complete' || (!result.indexed && !result.listing.partial)) {
        cancelFolderSelectionMeasurement();
        const shared = smbLastFailure();
        setFailure(new FolderFailure(shared?.reason ?? 'access', shared?.code ?? '', shared?.step));
        return;
      }
      handoffPartialSelection(result.listing);
      router.navigate({ pathname: '/', params: { rootChanged: '1', ...(returned ? { savedFolder: '1' } : {}), ...(!complete ? { optimizationIncomplete: '1' } : {}) } });
    } catch (error) {
      cancelFolderSelectionMeasurement();
      if (request.signal.aborted) return;
      reportException('settings', 'selectRoot', error);
      setFailure(error instanceof FolderFailure ? error : new FolderFailure('unknown', ''));
    } finally {
      progress?.remove();
      if (folderRequest.current === request) {
        folderRequest.current = null;
        if (!request.signal.aborted) setOptimization(null);
        selectingFolder.current = false;
      }
    }
  }

  function cancel() {
    // While connecting, the request to the server has to be stopped as well.
    if (connecting.current) { connecting.current = false; smbCancel(); }
    cancelFolderSelectionMeasurement();
    folderRequest.current?.abort();
    folderRequest.current = null;
    selectingFolder.current = false;
    setOptimization(null);
  }

  // Screens run this from a focus effect, which would run again on every render with a new function.
  const clearFailure = useCallback(() => setFailure(null), []);

  return { switchFolder, cancel, optimization, cancellable, failure, clearFailure };
}
