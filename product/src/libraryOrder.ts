import type { FileKind, ScannedEntry } from './scanPlan';

export type SortField = 'name' | 'addedAt' | 'modifiedAt' | 'sizeBytes';
export type ListingOrder = { field: SortField; descending: boolean; foldersFirst: boolean };

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const normalized = (text: string) => text.normalize('NFKC').toLocaleLowerCase();

export function listVisible<T extends ScannedEntry>(
  entries: readonly T[],
  query: string,
  order: ListingOrder,
  filter: FileKind | 'all',
): T[] {
  const size = (item: T) => item.kind === 'folder' ? item.folderSizeBytes : item.sizeBytes;
  return filterVisible(entries, query, filter).sort((a, b) => {
      if (order.foldersFirst) {
        const folders = Number(b.kind === 'folder') - Number(a.kind === 'folder');
        if (folders) return folders;
      }
      // Comparing names is the slow part, so dates and sizes ask for it only to break a tie.
      const nameOrder = () => names.compare(a.displayName || a.name, b.displayName || b.name)
        || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      const direction = order.descending ? -1 : 1;
      if (order.field === 'name') return direction * nameOrder();
      const left = order.field === 'sizeBytes' ? size(a) : a[order.field];
      const right = order.field === 'sizeBytes' ? size(b) : b[order.field];
      if (left == null || right == null) {
        return Number(left == null) - Number(right == null) || nameOrder();
      }
      return direction * (left - right) || nameOrder();
    });
}

export function filterVisible<T extends ScannedEntry>(
  entries: readonly T[],
  query: string,
  filter: FileKind | 'all',
): T[] {
  const term = normalized(query.trim());
  if (!term) return filter === 'all' ? [...entries] : entries.filter((item) => item.kind === filter);
  return entries.filter((item) => (filter === 'all' || item.kind === filter)
    && (normalized(item.name).includes(term) || normalized(item.displayName || item.name).includes(term)));
}
