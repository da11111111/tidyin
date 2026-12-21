import { invalidateDirectoryVisits } from './directoryVisitEpoch.ts';

export type PreviewData = { uri: string | null; counts?: { photos: number; videos: number } };

// Display-only cache survives list remounts. Source access is still checked for
// every actual operation. A generation prevents late work restoring cleared data.
const values = new Map<string, PreviewData>();
const listeners = new Set<() => void>();
let generation = 0;
let epoch = 0;
export function previewCacheGeneration() { return generation; }
export function previewCacheEpoch() { return epoch; }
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
  epoch++;
  invalidateDirectoryVisits();
  for (const listener of listeners) listener();
}

// A directory scan can change its own cover and the covers of its ancestors.
// Keep unrelated photo and video previews available when indexing a folder.
export function invalidateDirectoryPreviews(rootId: string, path: readonly string[]) {
  let changed = false;
  const directory = path.join('/');
  for (const key of values.keys()) {
    const [root, address, kind] = JSON.parse(key) as [string, string, string];
    if (root === rootId && kind === 'folder' &&
        (directory === address || directory.startsWith(address + '/'))) {
      values.delete(key);
      changed = true;
    }
  }
  if (changed) {
    generation++;
    for (const listener of listeners) listener();
  }
}
