import type { SQLiteDatabase } from 'expo-sqlite';

/** Whether a file operation still has to be settled. One local query avoids
 * three recovery passes on every directory visit; it includes every state the
 * corresponding recovery routines examine.
 *
 * The background scan starts no recovery, so it waits only for work that can
 * still change files. A record already given up on ("needs_recovery") can stay for good,
 * and would otherwise stop every folder from ever being organized or operated. */
export async function hasPendingRecovery(
  db: Pick<SQLiteDatabase, 'getFirstAsync'>, root: string, { background = false } = {},
) {
  const imports = background ? "('publishing')" : "('publishing', 'needs_recovery')";
  const givenUp = background ? '' : ", 'needs_recovery'";
  return !!await db.getFirstAsync(`SELECT 1 FROM operations op JOIN operation_items item ON item.operation_id = op.id
    WHERE op.root_id = ? AND (
      (op.kind IN ('import', 'create_zip', 'extract_zip', 'extract_rar') AND item.state IN ${imports} AND item.expected_fingerprint IS NOT NULL)
      OR (op.kind IN ('move', 'archive_retire', 'trash') AND item.state IN ('running', 'destination_verified', 'source_removed'${givenUp}))
      OR (op.kind = 'trash_restore' AND item.state IN ('planned', 'running', 'destination_verified', 'source_removed'${givenUp}))
    ) LIMIT 1;`, root);
}
