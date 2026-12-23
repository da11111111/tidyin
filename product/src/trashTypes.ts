import type { ItemState } from './operationJournal';

export type TrashRow = {
  id: string;
  /** The folder it was deleted from. */
  root_id: string;
  item_id: string;
  name: string;
  kind: 'folder' | 'photo' | 'video' | 'archive' | 'other';
  original_locator: string;
  trash_locator: string;
  fingerprint: string;
  expires_at: number;
  elapsed_ms: number;
  state: 'held' | 'purge_pending';
  /** A folder counts everything in it. Null when no size was recorded. */
  size_bytes: number | null;
};

export type SavedRestore = {
  operation: string; task: string; trashId: string; source: string; destination: string; fingerprint: string;
  state: ItemState;
};
