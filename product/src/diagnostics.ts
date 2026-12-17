type Sink = (operation: string, stage: string) => void;
let sink: Sink | undefined;
export function setDiagnosticSink(next: Sink) { sink = next; }
export function reportDiagnostic(operation: string, stage: string) {
  if (!/^[A-Za-z0-9]{1,40}$/.test(operation) || !/^[A-Za-z0-9]{1,40}$/.test(stage)) return;
  try { sink?.(operation, stage); } catch { /* Diagnostics must not change operation outcomes. */ }
}
