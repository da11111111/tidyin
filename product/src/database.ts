import type { SQLiteDatabase } from 'expo-sqlite';

import { fileIndexSchema } from './fileIndexSchema.ts';
import { mediaSchema } from './mediaSchema.ts';

export const themePreferences = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof themePreferences)[number];

type ThemeDatabase = Pick<SQLiteDatabase, 'getFirstAsync' | 'runAsync'>;

export async function readTheme(db: ThemeDatabase): Promise<ThemePreference> {
  const row = await db.getFirstAsync<{ value_json: string }>(
    'SELECT value_json FROM settings WHERE key = ?;',
    'theme',
  );
  if (!row) return 'system';
  try {
    const value: unknown = JSON.parse(row.value_json);
    return themePreferences.find((preference) => preference === value) ?? 'system';
  } catch (error) {
    if (error instanceof SyntaxError) return 'system';
    throw error;
  }
}

export async function saveTheme(db: ThemeDatabase, preference: ThemePreference): Promise<void> {
  await db.runAsync(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json, updated_at = excluded.updated_at;`,
    'theme',
    JSON.stringify(preference),
    Date.now(),
  );
}

export async function migrate(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA foreign_keys = ON;');
  await db.withExclusiveTransactionAsync(async (tx) => {
    const version = await tx.getFirstAsync<{ user_version: number }>(
      'PRAGMA user_version;',
    );
    if (!version || version.user_version > 3) {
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
  });
}
