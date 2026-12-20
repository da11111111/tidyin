type Category = 'unspecified' | 'type' | 'range' | 'error' | 'unknown';
type Sink = (operation: string, stage: string, category: Category, nativeCode: number | null) => void;
let sink: Sink | undefined;
type PerformanceSink = (stage: string, elapsedMs: number, count: number, cached: boolean) => void;
let performanceSink: PerformanceSink | undefined;
export function setPerformanceSink(next: PerformanceSink) { performanceSink = next; }
export function reportPerformance(stage: string, elapsedMs: number, count = -1, cached = false) {
  if (!/^[A-Za-z0-9]{1,40}$/.test(stage) || !Number.isFinite(elapsedMs)) return;
  try { performanceSink?.(stage, Math.max(0, Math.round(elapsedMs)), Number.isSafeInteger(count) ? count : -1, cached); }
  catch { /* Performance logging must not change operation outcomes. */ }
}
export function performanceNow() { return globalThis.performance?.now() ?? Date.now(); }
export async function measurePerformance<T>(stage: string, work: () => Promise<T>, count = -1, cached = false): Promise<T> {
  const start = performanceNow();
  try { return await work(); }
  finally { reportPerformance(stage, performanceNow() - start, count, cached); }
}
export function setDiagnosticSink(next: Sink) { sink = next; }
export function reportDiagnostic(operation: string, stage: string, category: Category = 'unspecified', nativeCode: number | null = null) {
  if (!/^[A-Za-z0-9]{1,40}$/.test(operation) || !/^[A-Za-z0-9]{1,40}$/.test(stage)) return;
  const code = nativeCode !== null && Number.isSafeInteger(nativeCode) ? nativeCode : null;
  try { sink?.(operation, stage, category, code); } catch { /* Diagnostics must not change operation outcomes. */ }
}

export function reportException(operation: string, stage: string, error: unknown) {
  const category = error instanceof TypeError ? 'type' : error instanceof RangeError ? 'range'
    : error instanceof Error ? 'error' : 'unknown';
  const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number'
    ? error.code : null;
  reportDiagnostic(operation, stage, category, code);
}
