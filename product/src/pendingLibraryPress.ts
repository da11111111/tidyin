export type PendingLibraryPresses = {
  register: (cancel: () => void) => () => void;
  cancelPending: () => void;
};

// List scroll cancels the single not-yet-recognized row press that can be previewing.
export function createPendingLibraryPress(): PendingLibraryPresses {
  let pending: { cancel: () => void; active: boolean } | null = null;
  const cancelPending = () => {
    const current = pending;
    if (!current) return;
    pending = null;
    current.active = false;
    current.cancel();
  };
  return {
    register(cancel) {
      cancelPending();
      const current = { cancel, active: true };
      pending = current;
      return () => {
        if (!current.active) return;
        current.active = false;
        if (pending === current) pending = null;
      };
    },
    cancelPending,
  };
}
