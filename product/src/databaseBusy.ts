/** SQLite refuses at once while another connection is writing. Every write here can simply be
 * asked again: a refused transaction has been rolled back as a whole. */
export function isDatabaseBusy(error: unknown): boolean {
  return error instanceof Error && /database( table)? is locked|database is busy|SQLITE_(BUSY|LOCKED)/i.test(error.message);
}

export async function retryWhenBusy<T>(work: () => Promise<T>, attempts = 30,
  wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); })): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await work(); }
    catch (error) {
      if (attempt >= attempts || !isDatabaseBusy(error)) throw error;
      await wait(Math.min(25 * attempt, 250));
    }
  }
}

const METHODS = ['execAsync', 'runAsync', 'getFirstAsync', 'getAllAsync', 'withExclusiveTransactionAsync'] as const;

/** Makes every call on this connection wait its turn instead of failing. Calls made inside a
 * transaction go through the transaction's own connection, so it is retried as a whole. */
export function waitWhenBusy(db: object) {
  const target = db as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const name of METHODS) {
    const original = target[name];
    target[name] = (...args: unknown[]) => retryWhenBusy(() => original.apply(db, args));
  }
}
