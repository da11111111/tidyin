import { readSetting, saveSetting } from './database.ts';
import type { ListingOrder } from './libraryOrder.ts';
import type { FileKind } from './scanPlan.ts';

export type LibraryView = { filter: FileKind | 'all'; order: ListingOrder };

export const defaultLibraryView: LibraryView = {
  filter: 'all', order: { field: 'addedAt', descending: true, foldersFirst: true },
};

const filters: readonly LibraryView['filter'][] = ['all', 'folder', 'photo', 'video', 'archive', 'other'];
const fields: readonly ListingOrder['field'][] = ['name', 'addedAt', 'modifiedAt', 'sizeBytes'];

/** The chosen filter and sort order. Anything unreadable falls back to the default. */
export async function readLibraryView(db: Parameters<typeof readSetting>[0]): Promise<LibraryView> {
  const saved = await readSetting(db, 'libraryView');
  if (typeof saved !== 'string') return defaultLibraryView;
  const [filter, field, descending, foldersFirst] = saved.split(':');
  const knownFilter = filters.find((value) => value === filter);
  const knownField = fields.find((value) => value === field);
  if (!knownFilter || !knownField) return defaultLibraryView;
  return { filter: knownFilter, order: { field: knownField, descending: descending === '1', foldersFirst: foldersFirst === '1' } };
}

export function saveLibraryView(db: Parameters<typeof saveSetting>[0], { filter, order }: LibraryView) {
  return saveSetting(db, 'libraryView', [filter, order.field, Number(order.descending), Number(order.foldersFirst)].join(':'));
}
