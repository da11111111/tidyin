import { developmentServerOrigin } from './developmentServerOrigin';
import { traceInterval, createLibraryInteractionTrace, type LibraryTraceEvent, type LibraryTraceFields } from './libraryInteractionTraceCore';

export type { LibraryTraceEvent, LibraryTraceFields } from './libraryInteractionTraceCore';
export const libraryTraceKind = { folder: 1, photo: 2, video: 3, archive: 4, other: 5 } as const;
export const libraryTraceAction = { select: 1, rename: 2, move: 3, extract: 4, compress: 5, favorite: 6, cover: 7, delete: 8,
  unfavorite: 9, removeHistory: 10, openFolder: 11, save: 12 } as const;

const trace = createLibraryInteractionTrace({
  now: Date.now,
  session: Date.now(),
  schedule: (callback, delay) => { setTimeout(callback, delay); },
  send: async (records) => {
    const origin = developmentServerOrigin();
    if (!origin) return false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(`${origin}/__tidyin/interaction-trace`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-ndjson' },
        body: records.map((record) => JSON.stringify(record)).join('\n') + '\n', signal: controller.signal,
      });
      return response.status === 204;
    } finally { clearTimeout(timeout); }
  },
});

export function traceLibraryEvent(event: LibraryTraceEvent, fields: LibraryTraceFields = {}) {
  if (typeof __DEV__ !== 'undefined' && __DEV__) trace.record(event, fields);
}

let intervalId = 0;
export function beginLibraryInterval(event: LibraryTraceEvent, fields: LibraryTraceFields = {}) {
  return traceInterval(traceLibraryEvent, () => performance.now(), event, ++intervalId, fields);
}

export function traceLibraryButton(event: Extract<LibraryTraceEvent, `button${string}`>, action: () => void) {
  return () => {
    const end = beginLibraryInterval(event);
    try {
      const result: unknown = action();
      if (result instanceof Promise) return result.then(
        (value) => { end(true); return value; }, (error) => { end(false); throw error; });
      end(true);
    } catch (error) { end(false); throw error; }
  };
}

export function recentLibraryInteractionTrace() {
  return typeof __DEV__ !== 'undefined' && __DEV__ ? trace.recent().map((record) => JSON.stringify(record)).join('\n') : '';
}
