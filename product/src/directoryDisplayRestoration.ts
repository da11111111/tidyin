// A listing can be displayed before indexing finishes. Restore its position
// before the first render and never restore again when that same read finishes.
export function createDirectoryDisplayRestoration(restore: () => void) {
  let queued = false;
  return {
    queueOnce() {
      if (queued) return false;
      queued = true;
      restore();
      return true;
    },
  };
}
