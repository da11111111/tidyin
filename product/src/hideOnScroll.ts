export type ScrollPlace = { offset: number; content: number; viewport: number };

/** The offset without the bounce past either end, which is not the list moving on. */
export function withinList({ offset, content, viewport }: ScrollPlace) {
  return Math.max(0, Math.min(offset, content - viewport));
}

/** How far up the row above the list sits: it goes with the finger, down to its own height,
 * and never further than the list is from its top. */
export function rowLift(lift: number, moved: number, offset: number, row: number) {
  return Math.max(0, Math.min(lift + moved, row, offset));
}
