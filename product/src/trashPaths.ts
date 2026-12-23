// The root-level namespace is reserved for the app's trash storage. A locator starting with
// the app-trash name is resolved inside the app, not inside the selected folder.
export const appTrashPrefix = '.tidyin-apptrash-';
export const trashFolderName = /^\.tidyin-(?:app)?trash-[a-f0-9]{32}$/;
export function isReservedTrashPath(path: readonly string[]): boolean {
  return path.length > 0 && trashFolderName.test(path[0]);
}
