import { requireOptionalNativeModule } from 'expo';
import { reportException } from './diagnostics';

type NativeWork = {
  beginBackgroundWork: (kind: string, title: string, subtitle: string) => Promise<string | null>;
  backgroundProgress: (id: string, percent: number) => void;
  endBackgroundWork: (id: string, success: boolean) => Promise<boolean>;
  addListener: (event: 'onBackgroundExpired', listener: (event: { id: string }) => void) => { remove: () => void };
};
const native = requireOptionalNativeModule<NativeWork>('TidyinFiles');
const lastProgress = new Map<string, number>();
const subscriptions = new Map<string, { remove: () => void }>();

export async function beginWork(kind: 'import' | 'compress' | 'extract', title: string, subtitle: string, controller: AbortController) {
  if (!native) return null;
  let id: string | null = null;
  const subscription = native.addListener('onBackgroundExpired', (event) => { if (event.id === id) controller.abort(); });
  try {
    id = await native.beginBackgroundWork(kind, title, subtitle);
    if (id) subscriptions.set(id, subscription);
    else subscription.remove();
    return id;
  } catch (error) {
    subscription.remove(); reportException('background', 'begin', error); return null;
  }
}
export function updateWork(id: string | null, percent: number) {
  if (!id || !Number.isFinite(percent)) return;
  const value = Math.max(0, Math.min(100, Math.floor(percent)));
  if (value <= (lastProgress.get(id) ?? -1)) return;
  lastProgress.set(id, value);
  try { native?.backgroundProgress(id, value); }
  catch (error) { reportException('background', 'progress', error); }
}
export async function endWork(id: string | null, success: boolean) {
  if (!id) return;
  subscriptions.get(id)?.remove();
  subscriptions.delete(id);
  lastProgress.delete(id);
  try { await native?.endBackgroundWork(id, success); }
  catch (error) { reportException('background', 'end', error); }
}
