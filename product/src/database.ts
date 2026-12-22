import type { SQLiteDatabase } from 'expo-sqlite';

import { fileIndexSchema } from './fileIndexSchema.ts';
import { directorySnapshotSchema } from './directorySnapshotSchema.ts';
import { mediaSchema } from './mediaSchema.ts';
import { adoptArchivedTrash, removeLegacyFinishedTrash, trashSchema } from './trashSchema.ts';

export const themePreferences = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof themePreferences)[number];

type ThemeDatabase = Pick<SQLiteDatabase, 'getFirstAsync' | 'runAsync'>;

export async function readSetting(db: Pick<ThemeDatabase, 'getFirstAsync'>, key: string): Promise<unknown> {
  const row = await db.getFirstAsync<{ value_json: string }>(
    'SELECT value_json FROM settings WHERE key = ?;',
    key,
  );
  if (!row) return undefined;
  try {
    return JSON.parse(row.value_json) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export async function readTheme(db: ThemeDatabase): Promise<ThemePreference> {
  const value = await readSetting(db, 'theme');
  return themePreferences.find((preference) => preference === value) ?? 'system';
}

export function saveTheme(db: ThemeDatabase, preference: ThemePreference): Promise<void> {
  return saveSetting(db, 'theme', preference);
}

export async function saveSetting(db: Pick<ThemeDatabase, 'runAsync'>, key: string, value: string | number | boolean): Promise<void> {
  await db.runAsync(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json, updated_at = excluded.updated_at;`,
    key,
    JSON.stringify(value),
    Date.now(),
  );
}

export async function migrate(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA foreign_keys = ON;');
  await db.withExclusiveTransactionAsync(async (tx) => {
    const version = await tx.getFirstAsync<{ user_version: number }>(
      'PRAGMA user_version;',
    );
    // Version 9 changes only the snapshot update trigger. Its tables remain
    // compatible with version 8, so existing data can be opened unchanged.
    if (!version || version.user_version > 9) {
      throw new Error('Unsupported tidyin database version');
    }
    if (version.user_version === 0) {
      await tx.execAsync(`
        CREATE TABLE settings (
          key TEXT PRIMARY KEY NOT NULL,
          value_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        PRAGMA user_version = 1;
      `);
    }
    if (version.user_version < 2) {
      await tx.execAsync(fileIndexSchema);
      await tx.execAsync('PRAGMA user_version = 2;');
    }
    if (version.user_version < 3) {
      await tx.execAsync(mediaSchema);
      await tx.execAsync('PRAGMA user_version = 3;');
    }
    if (version.user_version < 4) {
      await tx.execAsync('ALTER TABLE covers ADD COLUMN jpeg_base64 TEXT; PRAGMA user_version = 4;');
    }
    if (version.user_version < 5) {
      await tx.execAsync(trashSchema);
      await tx.execAsync(adoptArchivedTrash);
      await tx.execAsync('PRAGMA user_version = 5;');
    }
    if (version.user_version < 6) {
      await tx.execAsync(removeLegacyFinishedTrash);
      await tx.execAsync('PRAGMA user_version = 6;');
    }
    if (version.user_version < 7) {
      await tx.execAsync('ALTER TABLE items ADD COLUMN display_name TEXT; PRAGMA user_version = 7;');
    }
    if (version.user_version < 8) {
      await tx.execAsync(directorySnapshotSchema);
      await tx.execAsync('PRAGMA user_version = 8;');
    }
  });
}
