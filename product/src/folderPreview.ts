import type { ScannedEntry } from './scanPlan';

/** What a long-pressed folder shows: its first entries, folders first, in name order. */
export function folderPreviewEntries(entries: readonly ScannedEntry[], limit = 6) {
  const sorted = [...entries].sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder')
    || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { shown: sorted.slice(0, limit), rest: Math.max(0, sorted.length - limit) };
}

/** Whole rows of three square tiles that fit the frame, with the paddings of the grid. */
export function folderPreviewCapacity(width: number, height: number) {
  const row = Math.max(1, (width - 4) / 3);
  // A square frame holds exactly three rows; the tolerance keeps rounding from losing the third.
  return Math.max(1, Math.floor((height - 4) / row + 0.01)) * 3;
}
