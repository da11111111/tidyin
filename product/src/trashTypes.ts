import type { ItemState } from './operationJournal';

export type TrashRow = {
  id: string;
  item_id: string;
  name: string;
  kind: 'folder' | 'photo' | 'video' | 'archive' | 'other';
  original_locator: string;
  trash_locator: string;
  fingerprint: string;
  expires_at: number;
  elapsed_ms: number;
  state: 'held' | 'purge_pending';
};

export type SavedRestore = {
  operation: string; task: string; trashId: string; source: string; destination: string; fingerprint: string;
  state: ItemState;
};
