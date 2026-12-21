import type { SQLiteDatabase } from 'expo-sqlite';

import { readSetting } from './database.ts';

export const cacheQualities = ['low', 'balanced', 'high'] as const;
export type CacheQuality = (typeof cacheQualities)[number];
export type StoragePreferences = { quality: CacheQuality };
export const defaultStorage: StoragePreferences = { quality: 'balanced' };

export function storagePreferences(quality: unknown): StoragePreferences {
  return {
    quality: cacheQualities.find((value) => value === quality) ?? defaultStorage.quality,
  };
}

export async function readStoragePreferences(db: SQLiteDatabase) {
  return storagePreferences(await readSetting(db, 'cacheQuality'));
}

export async function indexedStorage(db: SQLiteDatabase, root: string) {
  const row = await db.getFirstAsync<{ media: number; trash: number }>(
    `SELECT COALESCE(SUM(CASE WHEN state = 'active' AND kind IN ('photo', 'video') THEN size_bytes ELSE 0 END), 0) AS media,
            COALESCE(SUM(CASE WHEN state = 'trashed' AND kind <> 'folder' THEN size_bytes ELSE 0 END), 0) AS trash
     FROM items WHERE root_id = ? AND state IN ('active', 'trashed');`, root,
  );
  if (!row) throw new Error('Storage totals unavailable');
  return row;
}

export async function largeFiles(db: SQLiteDatabase, root: string, offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError('Invalid offset');
  return db.getAllAsync<{ id: string; name: string; size: number }>(
    `SELECT id, name, size_bytes AS size FROM items
     WHERE root_id = ? AND state = 'active' AND kind <> 'folder' AND size_bytes IS NOT NULL
     ORDER BY size_bytes DESC, id LIMIT 50 OFFSET ?;`, root, offset,
  );
}
