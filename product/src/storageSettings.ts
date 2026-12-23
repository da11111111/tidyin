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
