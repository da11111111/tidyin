import type { ScannedEntry } from './scanPlan';

/** What a long-pressed folder shows: its first entries, folders first, in name order. */
export function folderPreviewEntries(entries: readonly ScannedEntry[], limit = 6) {
  const sorted = [...entries].sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder')
    || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { shown: sorted.slice(0, limit), rest: Math.max(0, sorted.length - limit) };
}
