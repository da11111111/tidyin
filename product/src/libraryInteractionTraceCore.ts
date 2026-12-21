import schema from './libraryInteractionSchema.json' with { type: 'json' };

export type LibraryTraceEvent = keyof typeof schema.events;
export type LibraryTraceFields = Partial<Record<keyof typeof schema.fields, number | boolean>>;
export type LibraryTraceRecord = { time: number; elapsed: number; session: number; sequence: number; event: LibraryTraceEvent } & LibraryTraceFields;

export function traceInterval(record: (event: LibraryTraceEvent, fields: LibraryTraceFields) => void,
  now: () => number, event: LibraryTraceEvent, token: number, fields: LibraryTraceFields = {}) {
  const start = now();
  let ended = false;
  record(event, { ...fields, token, active: true });
  return (ready: boolean) => {
    if (ended) return;
    ended = true;
    record(event, { ...fields, token, active: false, ready, duration: now() - start });
  };
}

export function sanitizeLibraryTrace(event: string, fields: Record<string, unknown> = {}): LibraryTraceFields | null {
  if (!Object.hasOwn(schema.events, event)) return null;
  const safe: LibraryTraceFields = {};
  for (const key of Object.keys(schema.fields) as (keyof typeof schema.fields)[]) {
    const value = fields[key];
    if (typeof value === 'boolean') safe[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) safe[key] = Math.round(value * 100) / 100;
  }
  return safe;
}

// Bounded, ordered batches keep diagnostic traffic away from the gesture path.
export function createLibraryInteractionTrace(options: {
  now: () => number;
  session: number;
  send: (records: LibraryTraceRecord[]) => Promise<boolean>;
  schedule: (callback: () => void, delay: number) => void;
}) {
  const start = options.now();
  let sequence = 0;
  let pending: LibraryTraceRecord[] = [];
  const recent: LibraryTraceRecord[] = [];
  let scheduled = false;
  let sending = false;
  let failures = 0;
  const schedule = (delay: number) => {
    if (scheduled || sending || !pending.length) return;
    scheduled = true;
    options.schedule(() => { scheduled = false; void flush(); }, delay);
  };
  async function flush() {
    if (sending || !pending.length) return;
    sending = true;
    const batch = pending.splice(0, 64);
    let delivered = false;
    try { delivered = await options.send(batch); } catch { /* Logging cannot interrupt the UI. */ }
    if (delivered) failures = 0;
    else if (++failures <= 3) pending = [...batch, ...pending].slice(0, 512);
    else failures = 0;
    sending = false;
    schedule(delivered ? 250 : 1500);
  }
  return {
    record(event: LibraryTraceEvent, fields: LibraryTraceFields = {}) {
      const safe = sanitizeLibraryTrace(event, fields);
      if (!safe) return;
      const time = options.now();
      const record = { time, elapsed: Math.max(0, time - start), session: options.session, sequence: ++sequence, event, ...safe };
      recent.push(record);
      if (recent.length > 1000) recent.shift();
      pending.push(record);
      if (pending.length > 512) pending.shift();
      schedule(pending.length >= 64 ? 0 : 750);
    },
    recent: () => recent.map((record) => ({ ...record })),
    flush,
  };
}
