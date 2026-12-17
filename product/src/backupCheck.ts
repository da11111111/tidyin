import { backupDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { reportException } from './diagnostics';
import { backupPolicy } from './rootFiles';
import { classifyBackup, type BackupCheck } from './backupPolicy';
export type { BackupCheck } from './backupPolicy';

// Use SQLite's online backup API to inspect a consistent in-memory copy.
export async function checkBackup(db: SQLiteDatabase): Promise<BackupCheck> {
  const copy = await openDatabaseAsync(':memory:', { useNewConnection: true });
  try {
    await backupDatabaseAsync({ sourceDatabase: db, destDatabase: copy });
    const [integrity, foreignKeys, policy] = await Promise.all([
      copy.getAllAsync<{ integrity_check: string }>('PRAGMA integrity_check;'),
      copy.getAllAsync('PRAGMA foreign_key_check;'),
      backupPolicy(),
    ]);
    return classifyBackup(integrity.map((row) => row.integrity_check), foreignKeys.length, policy);
  } finally {
    try { await copy.closeAsync(); }
    catch (error) { reportException('backup', 'closeCopy', error); }
  }
}
