import { invalidateDirectoryVisits } from './directoryVisitEpoch.ts';

/** durationMs: undefined until asked, null when it cannot be told. */
export type PreviewData = { uri: string | null; durationMs?: number | null; counts?: { photos: number; videos: number } };

// Display-only cache survives list remounts. Source access is still checked for
// every actual operation. A generation prevents late work restoring cleared data.
const values = new Map<string, PreviewData>();
const listeners = new Set<() => void>();
// What was last shown for an entry, kept while its replacement is being made.
const shown = new Map<string, PreviewData>();
export function lastPreview(key: string) { return shown.get(key); }
export function forgetPreview(key: string) { shown.delete(key); }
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
  shown.delete(key);
  shown.set(key, value);
  if (shown.size > 512) shown.delete(shown.keys().next().value!);
}
/** Files were moved or removed: look every picture up again, but keep what is on screen until the
 * answer is there. Entries are keyed by identity, so a picture is never shown for another file. */
export function refreshPreviewCache() {
  values.clear();
  generation++;
  epoch++;
  invalidateDirectoryVisits();
  for (const listener of listeners) listener();
}
export function clearPreviewCache() {
  values.clear();
  shown.clear();
  generation++;
  epoch++;
  invalidateDirectoryVisits();
  for (const listener of listeners) listener();
}

/** Contents were saved for folders that had none, so their covers can be looked up now. */
export function retryDirectoryPreviews() {
  generation++;
  for (const listener of listeners) listener();
}

// Other caches of a folder's saved contents. Each says whether it was holding the one just written.
const holders: ((rootId: string, path: readonly string[]) => boolean)[] = [];
export function holdsDirectoryContents(forget: (rootId: string, path: readonly string[]) => boolean) {
  holders.push(forget);
}

// A directory scan can change its own cover and the covers of its ancestors.
// Keep unrelated photo and video previews available when indexing a folder.
export function invalidateDirectoryPreviews(rootId: string, path: readonly string[]) {
  // A folder looked at before and found without a picture has nothing in `values` to drop.
  let changed = holders.map((forget) => forget(rootId, path)).includes(true);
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
