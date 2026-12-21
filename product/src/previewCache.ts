export type PreviewData = { uri: string | null; counts?: { photos: number; videos: number } };

// Display-only cache survives list remounts. Source access is still checked for
// every actual operation. A generation prevents late work restoring cleared data.
const values = new Map<string, PreviewData>();
const listeners = new Set<() => void>();
let generation = 0;
export function previewCacheGeneration() { return generation; }
export function subscribePreviewCache(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function peekPreviewCache(key: string) { return values.get(key); }
export function getPreviewCache(key: string) {
  const value = values.get(key);
  if (value) { values.delete(key); values.set(key, value); }
  return value;
}
export function putPreviewCache(key: string, value: PreviewData, expectedGeneration: number) {
  if (expectedGeneration !== generation) return;
  values.delete(key);
  values.set(key, value);
  if (values.size > 512) values.delete(values.keys().next().value!);
}
export function clearPreviewCache() {
  values.clear();
  generation++;
  for (const listener of listeners) listener();
}
