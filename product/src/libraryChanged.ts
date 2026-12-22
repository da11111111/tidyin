// Set when another screen changes what the library lists, so it reads again on return.
let changed = false;
export function markLibraryChanged() { changed = true; }
export function takeLibraryChanged() {
  const was = changed;
  changed = false;
  return was;
}
