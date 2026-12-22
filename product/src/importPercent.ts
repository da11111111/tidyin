/** The share of the whole import done: `done` files are finished and `current` of the next one. */
export function overallPercent(done: number, count: number, current: number) {
  return Math.min(100, Math.round((done + current) / count * 100));
}
