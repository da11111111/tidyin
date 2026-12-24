import { performanceNow, reportPerformance } from './diagnostics.ts';

type Kind = 'Delete' | 'Move' | 'Rename' | 'Folder' | 'Compress' | 'Extract' | 'Import' | 'RemoveOriginal' | 'Restore'
  | 'Purge' | 'Expired';

/** Changes to files run one after another, behind the screen. It belongs to no screen, so leaving one
 * does not stop it. What has not started when the app ends is not done: the files stay where they were. */
export function createFileQueue() {
  let last: Promise<unknown> = Promise.resolve();
  let count = 0;
  return {
    /** Resolves or fails with the work; either way the next one goes on. */
    run<T>(kind: Kind, work: () => Promise<T>): Promise<T> {
      const asked = performanceNow();
      reportPerformance('queued' + kind, 0, count++);
      const result = last.then(async () => {
        const started = performanceNow();
        reportPerformance('queueWait' + kind, started - asked);
        try { return await work(); }
        finally { count--; reportPerformance('queueRun' + kind, performanceNow() - started, count); }
      });
      last = result.catch(() => {});
      return result;
    },
    busy: () => count > 0,
    /** Something waits behind the one that runs. */
    waiting: () => count > 1,
    async idle() { while (count > 0) await last; },
  };
}

export const fileQueue = createFileQueue();

const windowCloses = 400;
/** The folder that is managed cannot change under work that is still to be done in it. `show` puts up the
 * progress window; the picker can only open once that has gone. */
export async function waitForFileQueue(show: (waiting: boolean) => void) {
  if (!fileQueue.busy()) return;
  show(true);
  await fileQueue.idle();
  show(false);
  await new Promise((resolve) => setTimeout(resolve, windowCloses));
}
