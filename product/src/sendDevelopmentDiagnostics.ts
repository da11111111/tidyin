import { NativeModules, TurboModuleRegistry, type TurboModule } from 'react-native';

import { developmentDiagnostics } from './diagnostics';
import { readDevelopmentDiagnostics } from './rootFiles';

interface SourceCodeModule extends TurboModule {
  getConstants(): { scriptURL?: string };
}

export async function sendDevelopmentDiagnostics(): Promise<'sent' | 'partial' | 'empty' | 'unavailable' | 'failed'> {
  if (!__DEV__) return 'unavailable';
  const source = TurboModuleRegistry.get<SourceCodeModule>('SourceCode');
  const scriptURL = source?.getConstants?.().scriptURL ?? NativeModules.SourceCode?.scriptURL;
  if (typeof scriptURL !== 'string') return 'unavailable';
  // React Native's URL implementation appends a relative path to the full
  // bundle URL. Extract the LAN origin before adding the receiver path.
  const origin = /^(https?:\/\/(?:localhost|127\.[\d.]+|10\.[\d.]+|192\.168\.[\d.]+|172\.(?:1[6-9]|2\d|3[01])\.[\d.]+|[\w.-]+\.local|\[::1\])(?::\d{1,5})?)(?=[/?#]|$)/i.exec(scriptURL)?.[1];
  if (!origin) return 'unavailable';
  const stored = await readDevelopmentDiagnostics();
  const body = stored ?? (developmentDiagnostics() || JSON.stringify({
    time: Date.now(), operation: 'diagnostics', stage: 'noJavaScriptEvents',
  }));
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
