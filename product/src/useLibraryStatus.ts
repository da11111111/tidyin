import { useEffect, useState, useSyncExternalStore } from 'react';

import type { useLabels } from './labels';
import { traceLibraryButton } from './libraryInteractionTrace';
import { folderScan } from './optimizeSelectedDirectory';
import type { DirectoryListing } from './rootFiles';
import { statusDemo } from './statusDemo';
import { combineStatus, type Failure, type TaskStatus } from './statusSummary';
import type { useNotices } from './useNotices';

/** What the library's status card says: the running task, lasting conditions and messages. */
export function useLibraryStatus({ text, listing, recoveryPending, path, load, task, notices }: {
  text: ReturnType<typeof useLabels>;
  listing: DirectoryListing;
  recoveryPending: boolean;
  path: readonly string[];
  load: (segments: readonly string[], selecting?: boolean, force?: boolean) => Promise<unknown>;
  task: TaskStatus | undefined;
  notices: ReturnType<typeof useNotices>;
}) {
  const { setNotice } = notices;
  useEffect(() => {
    const announce = () => {
      if (folderScan.state() !== 'partial') return;
      setNotice(text.folderPartial);
      folderScan.acknowledge();
    };
    const unsubscribe = folderScan.subscribe(announce);
    // The scan may have finished while this screen was not mounted.
    void Promise.resolve().then(announce);
    return unsubscribe;
  }, [setNotice, text.folderPartial]);
  const [hiddenPartial, setHiddenPartial] = useState<typeof listing>();
  const [hiddenRecovery, setHiddenRecovery] = useState(false);
  if (hiddenRecovery && !recoveryPending) setHiddenRecovery(false);
  // Conditions that last until they are fixed or closed.
  const standing: Failure[] = [
    ...(listing.status === 'complete' && listing.partial && hiddenPartial !== listing ? [{
      key: 'partial', title: text.folderPartial, detail: '', dismiss: () => setHiddenPartial(listing),
      actions: [{ label: text.retry, primary: true,
        onPress: traceLibraryButton('buttonRetry', () => { void load(path, false, true); }) }],
    }] : []),
    ...(recoveryPending && !hiddenRecovery ? [{
      key: 'recovery', title: text.renamePending, detail: '', actions: [], dismiss: () => setHiddenRecovery(true),
    }] : []),
  ];
  const demo = useSyncExternalStore(statusDemo.subscribe, statusDemo.state);
  return combineStatus(demo ?? task, [...standing, ...notices.failures], notices.succeeded, text.backgroundOrganized);
}
