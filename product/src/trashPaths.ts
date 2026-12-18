// The root-level namespace is reserved for the app's private trash storage.
export function isReservedTrashPath(path: readonly string[]): boolean {
  return path.length > 0 && /^\.tidyin-trash-[a-f0-9]{32}$/.test(path[0]);
}
