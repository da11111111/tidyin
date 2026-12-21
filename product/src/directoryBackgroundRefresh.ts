/** Background scans are limited to the root immediately after selection. */
export function shouldRefreshSelectedRoot(cached: boolean, path: readonly string[], selecting: boolean, rootChanged?: string) {
  return cached && path.length === 0 && (selecting || rootChanged === '1');
}

/** One cancellable refresh may update the currently displayed library directory. */
export function createDirectoryBackgroundRefresh() {
  let active: AbortController | null = null;
  const cancel = () => { active?.abort(); active = null; };
  return {
    cancel,
    async run<T>(options: {
      current: () => boolean; activeRoot: () => Promise<string | null>; root: string;
      read: (signal: AbortSignal) => Promise<T>; publish: (result: T) => void; failed: (error?: unknown) => void;
      unavailable: () => void;
    }) {
      cancel();
      const controller = new AbortController();
      active = controller;
      const current = () => active === controller && !controller.signal.aborted && options.current();
      try {
        if (!current()) return;
        const result = await options.read(controller.signal);
        if (!current()) return;
        const root = await options.activeRoot();
        if (!current()) return;
        if (root === null) { options.unavailable(); return; }
        if (root !== options.root) return;
        options.publish(result);
      } catch (error) {
        if (current()) {
          const root = await options.activeRoot().catch(() => null);
          if (current() && root === null) options.unavailable();
          else if (current() && root === options.root) options.failed(error);
        }
      } finally {
        if (active === controller) active = null;
      }
    },
  };
}

export const directoryBackgroundRefresh = createDirectoryBackgroundRefresh();
