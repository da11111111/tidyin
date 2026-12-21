import { diagnosticSource } from './diagnosticSources.ts';

export type Category = 'unspecified' | 'type' | 'range' | 'error' | 'unknown';
export type DiagnosticReason = 'permission' | 'notFound' | 'network' | 'timeout' | 'cancelled'
  | 'capacity' | 'conflict' | 'invalid' | 'database' | 'unsupported' | 'unknown';
export type DiagnosticContext = { reason: DiagnosticReason; source?: string; line?: number };
type Sink = (operation: string, stage: string, category: Category, nativeCode: number | null,
  context?: DiagnosticContext) => void;
let sink: Sink | undefined;
const pending: [string, string, Category, number | null, DiagnosticContext | undefined][] = [];
type PerformanceSink = (stage: string, elapsedMs: number, count: number, cached: boolean) => void;
let performanceSink: PerformanceSink | undefined;
const recentDiagnostics: string[] = [];
export function developmentDiagnostics() { return recentDiagnostics.join('\n'); }
export function clearDevelopmentDiagnostics() { recentDiagnostics.length = 0; }

function rememberDevelopmentDiagnostic(entry: object) {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;
  if (recentDiagnostics.length >= 1000) recentDiagnostics.shift();
  recentDiagnostics.push(JSON.stringify({ time: Date.now(), ...entry }));
}
export function setPerformanceSink(next: PerformanceSink) { performanceSink = next; }
export function reportPerformance(stage: string, elapsedMs: number, count = -1, cached = false) {
  if (!/^[A-Za-z0-9]{1,40}$/.test(stage) || !Number.isFinite(elapsedMs)) return;
  rememberDevelopmentDiagnostic({ operation: 'folderPerformance', stage, elapsedMs: Math.max(0, Math.round(elapsedMs)), count, cached });
  try { performanceSink?.(stage, Math.max(0, Math.round(elapsedMs)), Number.isSafeInteger(count) ? count : -1, cached); }
  catch { /* Performance logging must not change operation outcomes. */ }
}
export function performanceNow() { return globalThis.performance?.now() ?? Date.now(); }
export async function measurePerformance<T>(stage: string, work: () => Promise<T>, count = -1, cached = false): Promise<T> {
  const start = performanceNow();
  try { return await work(); }
  finally { reportPerformance(stage, performanceNow() - start, count, cached); }
}
export function setDiagnosticSink(next: Sink) {
  sink = next;
  for (const entry of pending.splice(0)) {
    try { if (entry[4]) next(...entry); else next(entry[0], entry[1], entry[2], entry[3]); }
    catch { /* Diagnostics must not change operation outcomes. */ }
  }
}
export function reportDiagnostic(operation: string, stage: string, category: Category = 'unspecified', nativeCode: number | null = null,
  context?: DiagnosticContext) {
  if (!/^[A-Za-z0-9]{1,40}$/.test(operation) || !/^[A-Za-z0-9]{1,40}$/.test(stage)) return;
  const code = nativeCode !== null && Number.isSafeInteger(nativeCode) ? nativeCode : null;
  rememberDevelopmentDiagnostic({ operation, stage, category, code, ...context });
  if (!sink) {
    if (pending.length >= 100) pending.shift();
    pending.push([operation, stage, category, code, context]);
    return;
  }
  try {
    if (context) sink(operation, stage, category, code, context);
    else sink(operation, stage, category, code);
  } catch { /* Diagnostics must not change operation outcomes. */ }
}

function classifyReason(error: unknown): DiagnosticReason {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' && error.code.length <= 64) {
    const code = error.code.toUpperCase();
    if (['EACCES', 'EPERM', 'ERR_PERMISSION_DENIED'].includes(code)) return 'permission';
    if (['ENOENT', 'ERR_NOT_FOUND'].includes(code)) return 'notFound';
    if (['ETIMEDOUT', 'ERR_TIMEOUT'].includes(code)) return 'timeout';
    if (['ENOSPC', 'EDQUOT'].includes(code)) return 'capacity';
    if (['EEXIST', 'ERR_CONFLICT'].includes(code)) return 'conflict';
    if (['ECONNRESET', 'ECONNREFUSED', 'ENETUNREACH', 'ERR_NETWORK'].includes(code)) return 'network';
    if (code.startsWith('SQLITE_')) return 'database';
  }
  if (!(error instanceof Error)) return 'unknown';
  const name = error.name;
  const message = typeof error.message === 'string' ? error.message.slice(0, 2048).toLowerCase() : '';
  if (name === 'AbortError') return 'cancelled';
  if (/permission denied|operation not permitted|eacces|eperm|access denied/.test(message)) return 'permission';
  if (/not found|no such file|enoent/.test(message)) return 'notFound';
  if (/network request failed|network connection|offline|failed to fetch/.test(message)) return 'network';
  if (/timed? ?out|timeout|etimedout/.test(message)) return 'timeout';
  if (/no space|disk full|enospc|quota/.test(message)) return 'capacity';
  if (/already exists|eexist|conflict/.test(message)) return 'conflict';
  if (/sqlite|database|constraint failed/.test(message)) return 'database';
  if (name === 'TypeError' || name === 'RangeError' || /invalid argument/.test(message)) return 'invalid';
  if (/unsupported|not supported/.test(message)) return 'unsupported';
  return 'unknown';
}

export function reportException(operation: string, stage: string, error: unknown) {
  // Some provider exceptions are proxies or have throwing getters. Logging must
  // never replace the original error with a failure in the logger.
  let category: Category = 'unknown';
  let code: number | null = null;
  let reason: DiagnosticReason = 'unknown';
  let location: ReturnType<typeof diagnosticSource>;
  try {
    category = error instanceof TypeError ? 'type' : error instanceof RangeError ? 'range'
      : error instanceof Error ? 'error' : 'unknown';
    code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number'
      ? error.code : null;
  } catch { /* Some native errors expose throwing properties. */ }
  try {
    reason = classifyReason(error);
    let cause = error;
    const seen = new Set<unknown>();
    for (let depth = 0; cause instanceof Error && depth < 4 && !seen.has(cause); depth++) {
      seen.add(cause);
      const current = classifyReason(cause);
      if (current !== 'unknown' && (reason === 'unknown' || reason === 'invalid' || current !== 'invalid')) reason = current;
      location ??= diagnosticSource(cause.stack);
      try { cause = cause.cause; } catch { break; }
    }
  } catch { /* Retain the classification already obtained. */ }
  reportDiagnostic(operation, stage, category, code, { reason, ...location });
}
