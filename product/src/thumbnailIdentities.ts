import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

/** Remembers, in its own small database, which file number last produced a
 * thumbnail, so the native cache can answer without touching the SMB file.
 * The main database is untouched and losing this one only costs a reread. */
let opened: Promise<SQLiteDatabase> | null = null;

function database() {
  opened ??= openDatabaseAsync('thumbnail-identities.db').then(async (db) => {
    await db.execAsync('CREATE TABLE IF NOT EXISTS thumbnail_identities (key TEXT PRIMARY KEY NOT NULL, identity TEXT NOT NULL);');
    return db;
  });
  opened.catch(() => { opened = null; });
  return opened;
}

export function thumbnailIdentityMemory(key: string) {
  return {
    async get() {
      const row = await (await database()).getFirstAsync<{ identity: string }>(
        'SELECT identity FROM thumbnail_identities WHERE key = ?;', key);
      return row?.identity ?? null;
    },
    async set(identity: string) {
      await (await database()).runAsync(
        'INSERT OR REPLACE INTO thumbnail_identities (key, identity) VALUES (?, ?);', key, identity);
    },
  };
}

export async function forgetThumbnailIdentities() {
  await (await database()).runAsync('DELETE FROM thumbnail_identities;');
}
