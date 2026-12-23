import type { SQLiteDatabase } from 'expo-sqlite';
import { trashUptimeMs } from './rootFiles';
import { retainedElapsed, trashRetentionMs } from './trashPlan';

export async function refreshRetentionClock(db: SQLiteDatabase, rootId: string) {
  const uptime = trashUptimeMs();
  if (uptime === null || !Number.isFinite(uptime)) return;
  const now = { wallMs: Date.now(), uptimeMs: Math.floor(uptime) };
  await db.withExclusiveTransactionAsync(async (tx) => {
    const items = await tx.getAllAsync<{ id: string; elapsed_ms: number; observed_wall_ms: number | null; observed_uptime_ms: number | null }>(
      `SELECT id, elapsed_ms, observed_wall_ms, observed_uptime_ms FROM trash
       WHERE (root_id = ? OR trash_locator LIKE '.tidyin-apptrash-%') AND state = 'held' AND elapsed_ms < ?;`, rootId, trashRetentionMs,
    );
    for (const item of items) {
      const delta = item.observed_wall_ms === null || item.observed_uptime_ms === null ? 0 : retainedElapsed({
        wallMs: item.observed_wall_ms, uptimeMs: item.observed_uptime_ms,
      }, now);
      await tx.runAsync(
        `UPDATE trash SET elapsed_ms = ?, observed_wall_ms = ?, observed_uptime_ms = ?
         WHERE id = ? AND state = 'held';`,
        Math.min(trashRetentionMs, item.elapsed_ms + delta), now.wallMs, now.uptimeMs, item.id,
      );
    }
  });
}
