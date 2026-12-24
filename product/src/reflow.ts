import { useEffect, useState } from 'react';

/** How long deleted or moved entries take to shrink away. */
export const leaveDuration = 200;
/** How long after that change the others may still slide into their new places. */
const slideWindow = 1000;

export type Slot = { index: number; columns: number; width: number; height: number };

/** From the old place to the new one, as seen from the new one. */
export function slotOffset(from: number, to: number, columns: number, width: number, height: number) {
  return {
    x: (from % columns - to % columns) * width,
    y: (Math.floor(from / columns) - Math.floor(to / columns)) * height,
  };
}

/** Remembers where each entry was drawn. The grid rebuilds its rows when entries
 * move between them, so a cell cannot remember this itself. */
export function createReflow(now: () => number = Date.now) {
  const slots = new Map<string, Slot>();
  let until = 0;
  return {
    arm() { until = now() + slideWindow; },
    /** Records the new place and says where to slide from, if it should slide. */
    place(key: string, index: number, columns: number) {
      const before = slots.get(key);
      slots.set(key, { index, columns, width: before?.width ?? 0, height: before?.height ?? 0 });
      if (!before || before.index === index || before.columns !== columns || !before.height || now() > until) return null;
      return slotOffset(before.index, index, columns, before.width, before.height);
    },
    measure(key: string, width: number, height: number) {
      const slot = slots.get(key);
      if (slot) slots.set(key, { ...slot, width, height });
    },
  };
}
export type Reflow = ReturnType<typeof createReflow>;

/** Holds leaving entries in the list just long enough to shrink them away. */
export function useLeaving(leavingPaths: ReadonlySet<string> | null, reduceMotion: boolean, reflow: Reflow) {
  // Those that have finished shrinking. More may start to leave while these are still on their way out.
  const [settled, setSettled] = useState<ReadonlySet<string> | null>(null);
  if (settled && [...settled].some((path) => !leavingPaths?.has(path))) {
    const still = [...settled].filter((path) => leavingPaths?.has(path));
    setSettled(still.length ? new Set(still) : null);
  }
  useEffect(() => {
    reflow.arm();
    if (!leavingPaths || reduceMotion) return;
    const timer = setTimeout(() => { reflow.arm(); setSettled(leavingPaths); }, leaveDuration);
    return () => clearTimeout(timer);
  }, [leavingPaths, reduceMotion, reflow]);
  if (reduceMotion || !leavingPaths) return { hidden: leavingPaths, fading: null };
  const gone = settled && [...settled].every((path) => leavingPaths.has(path)) ? settled : null;
  return { hidden: gone, fading: gone?.size === leavingPaths.size ? null : leavingPaths };
}
