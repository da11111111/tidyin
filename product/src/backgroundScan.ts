export type BackgroundScanState = 'idle' | 'running' | 'done' | 'partial';
type ScanResult<T> = { root: T; complete: boolean };

/** Owns the one folder scan that continues after the top level is usable.
 * The caller's signal only applies until then; later, only a new scan or
 * cancel() stops it, so leaving a screen does not interrupt the traversal. */
export function createBackgroundScan(report: (error: unknown) => void) {
  let state: BackgroundScanState = 'idle';
  let current: AbortController | null = null;
  let percent = 0;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  let hideDone: ReturnType<typeof setTimeout> | undefined;
  const publish = (next: BackgroundScanState) => {
    clearTimeout(hideDone);
    if (state === next) return;
    state = next;
    // The completion mark is only a short confirmation.
    if (next === 'done') hideDone = setTimeout(() => publish('idle'), 2000);
    notify();
  };
  return {
    state: () => state,
    percent: () => percent,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    running: () => current !== null,
    acknowledge() { if (state === 'partial') publish('idle'); },
    cancel() {
      current?.abort();
      current = null;
      publish('idle');
    },
    /** Resolves as soon as the top level is ready, or when the scan ends first. */
    start<T>(
      run: (signal: AbortSignal, ready: (root: T) => void, progress: (percent: number) => void) => Promise<ScanResult<T>>,
      foreground?: AbortSignal,
    ): Promise<ScanResult<T>> {
      this.cancel();
      const controller = new AbortController();
      current = controller;
      percent = 0;
      const abort = () => controller.abort();
      if (foreground?.aborted) abort();
      foreground?.addEventListener('abort', abort);
      return new Promise((resolve, reject) => {
        let handedOff = false;
        const handOff = () => {
          handedOff = true;
          foreground?.removeEventListener('abort', abort);
        };
        void run(controller.signal, (root) => {
          if (controller.signal.aborted) return;
          handOff();
          publish('running');
          resolve({ root, complete: true });
        }, (next) => {
          if (current !== controller) return;
          percent = next;
          notify();
        }).then((result) => {
          const latest = current === controller;
          if (latest) current = null;
          if (!handedOff) { handOff(); resolve(result); }
          else if (latest) publish(result.complete ? 'done' : 'partial');
        }, (error) => {
          const latest = current === controller;
          if (latest) current = null;
          if (!handedOff) { handOff(); reject(error); return; }
          if (!latest || controller.signal.aborted) return;
          report(error);
          publish('partial');
        });
      });
    },
  };
}
