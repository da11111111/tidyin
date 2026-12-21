import { contextPressRemainingDuration, contextPressStartDelay } from './contextMenuLayout.ts';

type TimerOperations<Handle> = {
  now: () => number;
  set: (callback: () => void, delay: number) => Handle;
  clear: (handle: Handle) => void;
};

// Invalidate callbacks as well as clearing timers. A callback already queued
// before cancellation must never start a later gesture's animation.
export function createContextPreviewTimeline<Handle>(timers: TimerOperations<Handle>) {
  let pending: Handle | null = null;
  let generation = 0;
  const cancel = () => {
    ++generation;
    if (pending !== null) { timers.clear(pending); pending = null; }
  };
  return {
    cancel,
    schedule(start: number | null, immediate: boolean, onStart: (duration: number) => void) {
      cancel();
      const current = generation;
      const begin = () => {
        if (current !== generation) return;
        pending = null;
        const duration = start === null || immediate ? 100 : contextPressRemainingDuration(start, timers.now());
        // A delayed layout or timer cannot establish a long press. Recognition reschedules immediately.
        if (start !== null && !immediate && duration === 0) return;
        onStart(duration);
      };
      const delay = start === null || immediate ? 0 : contextPressStartDelay(start, timers.now());
      if (delay > 0) pending = timers.set(begin, delay);
      else begin();
    },
  };
}
