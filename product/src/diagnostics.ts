type Category = 'unspecified' | 'type' | 'range' | 'error' | 'unknown';
type Sink = (operation: string, stage: string, category: Category, nativeCode: number | null) => void;
let sink: Sink | undefined;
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
