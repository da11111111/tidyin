import { developmentDiagnostics } from './diagnostics';
import { developmentServerOrigin } from './developmentServerOrigin';
import { recentLibraryInteractionTrace } from './libraryInteractionTrace';
import { readDevelopmentDiagnostics } from './rootFiles';

export async function sendDevelopmentDiagnostics(): Promise<'sent' | 'partial' | 'empty' | 'unavailable' | 'failed'> {
  if (!__DEV__) return 'unavailable';
  const origin = developmentServerOrigin();
  if (!origin) return 'unavailable';
  const stored = await readDevelopmentDiagnostics();
  const body = [stored ?? developmentDiagnostics(), recentLibraryInteractionTrace()].filter(Boolean).join('\n') || JSON.stringify({
    time: Date.now(), operation: 'diagnostics', stage: 'noJavaScriptEvents',
  });
  if (!body) return 'empty';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${origin}/__tidyin/diagnostics`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-ndjson' }, body, signal: controller.signal,
    });
    if (response.status !== 204) return 'failed';
    return stored === undefined ? 'partial' : 'sent';
  } finally { clearTimeout(timeout); }
}
