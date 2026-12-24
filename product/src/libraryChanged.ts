// Set when another screen changes what the library lists, so it reads again on return.
let changed = false;
const listeners = new Set<() => void>();
export function markLibraryChanged() {
  changed = true;
  for (const listener of listeners) listener();
}
export function takeLibraryChanged() {
  const was = changed;
  changed = false;
  return was;
}
/** The library may be on screen again by the time the change is made. */
export function onLibraryChanged(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
