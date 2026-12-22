import type { SQLiteDatabase } from 'expo-sqlite';

import { networkIdentity } from './fileIdentity.ts';

const columns = [
  ['items', 'provider_id', 'root_id = ?'],
  ['items', 'fingerprint', 'root_id = ?'],
  ['trash', 'fingerprint', 'root_id = ?'],
  ['operation_items', 'expected_fingerprint', 'operation_id IN (SELECT id FROM operations WHERE root_id = ?)'],
] as const;

/** Rewrite identities saved with a provider file number into the form the native
 * module now returns for network folders (F20). Running it again changes nothing. */
export async function adoptNetworkIdentities(db: SQLiteDatabase, rootId: string, device = '0'): Promise<number> {
  let changed = 0;
  await db.withExclusiveTransactionAsync(async (tx) => {
    changed = 0;
    // Changing provider_id drops the complete-scan markers. The entries are the
    // same ones, so keep the markers: a large share must not be scanned again.
    const snapshots = await tx.getAllAsync<Record<string, string | number | null>>(
      'SELECT root_id, path, parent_id, label, directory_label, scanned_at FROM directory_snapshots WHERE root_id = ?;', rootId,
    );
    for (const [table, column, scope] of columns) {
      const rows = await tx.getAllAsync<{ id: string; value: string }>(
        `SELECT id, ${column} AS value FROM ${table} WHERE ${scope} AND ${column} IS NOT NULL;`, rootId,
      );
      for (const row of rows) {
        const next = networkIdentity(row.value, device);
        if (next === row.value) continue;
        await tx.runAsync(`UPDATE ${table} SET ${column} = ? WHERE id = ?;`, next, row.id);
        changed++;
      }
    }
    if (!changed) return;
    for (const marker of snapshots) {
      await tx.runAsync(
        `INSERT OR REPLACE INTO directory_snapshots (root_id, path, parent_id, label, directory_label, scanned_at)
         VALUES (?, ?, ?, ?, ?, ?);`,
        marker.root_id, marker.path, marker.parent_id, marker.label, marker.directory_label, marker.scanned_at,
      );
    }
  });
  return changed;
}

type Observe = (rootId: string, path: string) => Promise<{ state: string; fingerprint?: string | null }>;

/** The device number the installed native module reports for this folder, read from
 * any saved entry that is still there. */
async function reportedDevice(db: SQLiteDatabase, rootId: string, observe: Observe) {
  const rows = await db.getAllAsync<{ path: string }>(
    "SELECT relative_path AS path FROM items WHERE root_id = ? AND state = 'active' ORDER BY added_at DESC LIMIT 5;", rootId,
  );
  for (const { path } of rows) {
    const seen = await observe(rootId, path);
    if (seen.state !== 'present' || !seen.fingerprint) continue;
    const parts = seen.fingerprint.split(':');
    return parts[parts[0] === 'folder' ? 1 : 0];
  }
  return null;
}

const adopted = new WeakMap<SQLiteDatabase, Set<string>>();

/** Once per launch and folder. A failure is tried again at the next read. */
export async function adoptNetworkIdentitiesOnce(
  db: SQLiteDatabase, rootId: string, isNetwork: (rootId: string) => Promise<boolean>, observe: Observe,
) {
  const done = adopted.get(db) ?? new Set<string>();
  adopted.set(db, done);
  if (done.has(rootId) || !await isNetwork(rootId)) return;
  const device = await reportedDevice(db, rootId, observe);
  if (device === null) return;
  await adoptNetworkIdentities(db, rootId, device);
  done.add(rootId);
}
