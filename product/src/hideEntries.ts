import type { PendingChanges } from './fileActionContext';

/** Whether an entry is on its way out: moved or deleted itself, or inside a folder that is. */
export function isLeaving(leaving: ReadonlySet<string> | null, parts: readonly string[]) {
  return !!leaving && parts.some((_, index) => leaving.has(parts.slice(0, index + 1).join('/')));
}

/** Whether an operation still to finish has this entry, or a folder around it: another has to wait for that. */
export function isInUse({ leaving, renaming, held }: PendingChanges, parts: readonly string[]) {
  return isLeaving(leaving, parts) || isLeaving(held, parts) || (!!renaming && isLeaving(new Set(renaming.keys()), parts));
}

/** Shows entries under the names they are being given. Their own names stay, as the files still have them. */
export function withNewNames<T extends { name: string }>(entries: readonly T[], path: readonly string[],
  renaming: ReadonlyMap<string, string> | null): readonly T[] {
  if (!renaming) return entries;
  return entries.map((entry) => {
    const parent = 'parentPath' in entry ? entry.parentPath as readonly string[] : path;
    const name = renaming.get([...parent, entry.name].join('/'));
    return name === undefined ? entry : { ...entry, displayName: name };
  });
}
