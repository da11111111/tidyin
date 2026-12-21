import { NativeModules, TurboModuleRegistry, type TurboModule } from 'react-native';

interface SourceCodeModule extends TurboModule { getConstants(): { scriptURL?: string } }

export function developmentServerOrigin() {
  if (!__DEV__) return null;
  const source = TurboModuleRegistry.get<SourceCodeModule>('SourceCode');
  const scriptURL = source?.getConstants?.().scriptURL ?? NativeModules.SourceCode?.scriptURL;
  if (typeof scriptURL !== 'string') return null;
  return /^(https?:\/\/(?:localhost|127\.[\d.]+|10\.[\d.]+|192\.168\.[\d.]+|172\.(?:1[6-9]|2\d|3[01])\.[\d.]+|[\w.-]+\.local|\[::1\])(?::\d{1,5})?)(?=[/?#]|$)/i.exec(scriptURL)?.[1] ?? null;
}
