import type { SQLiteDatabase } from 'expo-sqlite';

import { applyDirectoryScanInTransaction } from './directoryIndex.ts';
import type { ScannedEntry } from './scanPlan.ts';

class DeferredDirectoryRegistration extends Error {}

/** Register the root and its directory index in one transaction. */
export async function recordDirectoryListing(
  db: Pick<SQLiteDatabase, 'withExclusiveTransactionAsync'>,
  listing: { rootId: string; label: string; entries: readonly ScannedEntry[]; partial?: boolean },
  path: readonly string[],
): Promise<boolean> {
  if (listing.partial || listing.entries.some(({ stableIdentity }) => !stableIdentity)) return false;
  const now = Date.now();
  try {
    await db.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync(
        `INSERT INTO roots (id, locator, provider, label, access_state, created_at)
         VALUES (?, ?, 'ios-files', ?, 'accessible', ?)
         ON CONFLICT(id) DO UPDATE SET label = excluded.label, access_state = 'accessible';`,
        listing.rootId, listing.rootId, listing.label, now,
      );
      const parent = path.length ? await tx.getFirstAsync<{ id: string }>(
        "SELECT id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active';",
        listing.rootId, path.join('/'),
      ) : null;
      if (path.length && !parent) throw new DeferredDirectoryRegistration();
      const seeds = await tx.getAllAsync<{ id: string }>(
        `WITH RECURSIVE ids(n) AS (
           SELECT 1 WHERE ? > 0 UNION ALL SELECT n + 1 FROM ids WHERE n < ?
         ) SELECT lower(hex(randomblob(16))) AS id FROM ids;`,
        listing.entries.length, listing.entries.length,
      );
      let next = 0;
      const result = await applyDirectoryScanInTransaction(
        tx, { rootId: listing.rootId, parentId: parent?.id ?? null },
        { complete: true, entries: listing.entries }, { now, createId: () => {
          const entry = seeds[next++];
          if (!entry) throw new Error('Unable to create an index identifier');
          return entry.id;
        } },
      );
      if (result.status !== 'applied') throw new DeferredDirectoryRegistration();
    });
    return true;
  } catch (error) {
    if (error instanceof DeferredDirectoryRegistration) return false;
    throw error;
  }
}
