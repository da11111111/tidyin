export type LibraryPressToken = number;

// Keeps late native callbacks from turning a released or cancelled touch into a long press.
export function createLibraryPressGate() {
  let generation = 0;
  let origin: { x: number; y: number } | undefined;
  let gesture: object | null = null;
  let state: 'idle' | 'pending' | 'released' | 'recognized' | 'cancelled' = 'idle';
  return {
    begin(nativeEvent: object, position?: { x: number; y: number }) {
      origin = position;
      gesture = nativeEvent;
      state = 'pending';
      return ++generation;
    },
    // Cancel before preview when the finger moves outside a small touch tolerance.
    move(token: number, x: number, y: number) {
      if (token !== generation || state !== 'pending' || !origin) return false;
      if (Math.hypot(x - origin.x, y - origin.y) <= 2) return false;
      state = 'cancelled';
      return true;
    },
    release(token: number) {
      if (token !== generation || state !== 'pending') return false;
      state = 'released';
      return true;
    },
    cancel(token: number | null, includeReleased = false) {
      if (token !== generation || (state !== 'pending' && !(includeReleased && state === 'released'))) return false;
      state = 'cancelled';
      return true;
    },
    recognize(token: number, nativeEvent: object) {
      if (token !== generation || state !== 'pending' || gesture !== nativeEvent) return false;
      state = 'recognized';
      return true;
    },
    shouldSkip(token: number | null) {
      return token === generation && (state === 'cancelled' || state === 'recognized');
    },
    complete(token: number | null) {
      if (token === generation && state === 'released') state = 'idle';
    },
  };
}
