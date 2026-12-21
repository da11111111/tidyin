export type ThumbnailRequest = readonly [root: string, path: string, identity: string, video: boolean, timeMs: number,
  modifiedAt?: number | null, sizeBytes?: number | null];

/** Bound bridge calls and share only in-flight requests. Native work already
 * started cannot be cancelled; consumers discard its result after leaving view. */
export function createThumbnailRequests(load: (...args: ThumbnailRequest) => Promise<string | null>) {
  const pending = new Map<string, { promise: Promise<string | null>; consumers: Set<AbortSignal> }>();
  const waiting: (() => void)[] = [];
  let running = 0;
  async function limited(work: () => Promise<string | null>, consumers: Set<AbortSignal>) {
    if (running >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      if (![...consumers].some((signal) => !signal.aborted)) return null;
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  }
  return (args: ThumbnailRequest, signal: AbortSignal) => {
    const key = JSON.stringify(args);
    const existing = pending.get(key);
    if (existing) { existing.consumers.add(signal); return existing.promise; }
    const consumers = new Set([signal]);
    const promise = limited(() => load(...args), consumers);
    pending.set(key, { promise, consumers });
    void promise.finally(() => { if (pending.get(key)?.promise === promise) pending.delete(key); }).catch(() => {});
    return promise;
  };
}
