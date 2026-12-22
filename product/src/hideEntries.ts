/** Whether an entry is on its way out: moved or deleted itself, or inside a folder that is. */
export function isLeaving(leaving: ReadonlySet<string> | null, parts: readonly string[]) {
  return !!leaving && parts.some((_, index) => leaving.has(parts.slice(0, index + 1).join('/')));
}
