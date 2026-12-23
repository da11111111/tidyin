import { reportDiagnostic } from './diagnostics.ts';
import type { SQLiteDatabase } from 'expo-sqlite';

import { applyDirectoryScanInTransaction } from './directoryIndex.ts';
import { invalidateDirectoryPreviews } from './previewCache.ts';
import { invalidateDirectoryVisits } from './directoryVisitEpoch.ts';
import { clearPartialDirectories } from './partialDirectoryCache.ts';
import { sameEntryIdentity } from './fileIdentity.ts';
import { readDirectoryIndexRevision } from './directoryIndexRevision.ts';
import type { ScannedEntry } from './scanPlan.ts';

class DeferredDirectoryRegistration extends Error {}

/** Register the root and its directory index in one transaction. */
export async function recordDirectoryListing(
  db: Pick<SQLiteDatabase, 'withExclusiveTransactionAsync'>,
  listing: { rootId: string; label: string; directoryLabel?: string; entries: readonly ScannedEntry[]; partial?: boolean },
  path: readonly string[],
  signal?: AbortSignal,
  expectedDirectoryIdentity?: string,
  requireMissingSnapshot = false,
  expectedIndexRevision?: string,
): Promise<boolean> {
  if (signal?.aborted) throw new Error('Directory refresh cancelled');
  if (listing.partial || listing.entries.some(({ stableIdentity }) => !stableIdentity)) return false;
  const now = Date.now();
  try {
    await db.withExclusiveTransactionAsync(async (tx) => {
      if (signal?.aborted) throw new Error('Directory refresh cancelled');
      if (expectedIndexRevision !== undefined) {
        // A selected root may be registered by its own parent-first plan. A
        // descendant still requires that root to remain accessible.
        if (path.length && !await tx.getFirstAsync(
          "SELECT 1 FROM roots WHERE id = ? AND access_state = 'accessible';", listing.rootId,
        )) throw new DeferredDirectoryRegistration();
        const revision = await readDirectoryIndexRevision(tx, listing.rootId, path, expectedDirectoryIdentity ?? null);
        if (revision !== expectedIndexRevision) throw new DeferredDirectoryRegistration();
      }
      await tx.runAsync(
        `INSERT INTO roots (id, locator, provider, label, access_state, created_at)
         VALUES (?, ?, 'ios-files', ?, 'accessible', ?)
         ON CONFLICT(id) DO UPDATE SET label = excluded.label, access_state = 'accessible';`,
        listing.rootId, listing.rootId, listing.label, now,
      );
      const parent = path.length ? await tx.getFirstAsync<{ id: string; provider_id: string | null }>(
        "SELECT id, provider_id FROM items WHERE root_id = ? AND relative_path = ? AND kind = 'folder' AND state = 'active';",
        listing.rootId, path.join('/'),
      ) : null;
      if (path.length && !parent) throw new DeferredDirectoryRegistration();
      if (expectedDirectoryIdentity && !sameEntryIdentity(parent?.provider_id ?? null, expectedDirectoryIdentity)) throw new DeferredDirectoryRegistration();
      if (requireMissingSnapshot && await tx.getFirstAsync(
        'SELECT 1 FROM directory_snapshots WHERE root_id = ? AND path = ?;', listing.rootId, path.join('/'),
      )) throw new DeferredDirectoryRegistration();
      const result = await applyDirectoryScanInTransaction(
        tx, { rootId: listing.rootId, parentId: parent?.id ?? null },
        { complete: true, entries: listing.entries }, { now,
          createId: () => { throw new Error('Unexpected identifier request'); },
          createIds: async (count) => {
            const ids: string[] = [];
            while (ids.length < count) {
              const batch = Math.min(500, count - ids.length);
              const rows = await tx.getAllAsync<{ id: string }>(
                `WITH RECURSIVE ids(n) AS (
                   SELECT 1 UNION ALL SELECT n + 1 FROM ids WHERE n < ?
                 ) SELECT lower(hex(randomblob(16))) AS id FROM ids;`, batch);
              if (rows.length !== batch) throw new Error('Unable to create index identifiers');
              ids.push(...rows.map(({ id }) => id));
            }
            return ids;
          },
        },
      );
      if (result.status !== 'applied') {
        // Without this the log cannot say why a folder never gets saved.
        reportDiagnostic('directoryIndex', result.reason);
        throw new DeferredDirectoryRegistration();
      }
      await tx.runAsync(
        `INSERT INTO directory_snapshots (root_id, path, parent_id, label, directory_label, scanned_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(root_id, path) DO UPDATE SET parent_id = excluded.parent_id, label = excluded.label,
           directory_label = excluded.directory_label, scanned_at = excluded.scanned_at;`,
        listing.rootId, path.join('/'), parent?.id ?? null, listing.label, listing.directoryLabel ?? null, now,
      );
      // Throw inside the transaction so a cancelled scan cannot commit.
      if (signal?.aborted) throw new Error('Directory refresh cancelled');
    });
    clearPartialDirectories(listing.rootId);
    invalidateDirectoryVisits();
    invalidateDirectoryPreviews(listing.rootId, path);
    return true;
  } catch (error) {
    if (error instanceof DeferredDirectoryRegistration) return false;
    throw error;
  }
}
