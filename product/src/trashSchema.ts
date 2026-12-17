export const trashSchema = `
  CREATE TABLE trash (
    id TEXT PRIMARY KEY NOT NULL,
    root_id TEXT NOT NULL REFERENCES roots(id),
    item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
    original_locator TEXT NOT NULL,
    trash_locator TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    deleted_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    elapsed_ms INTEGER NOT NULL DEFAULT 0 CHECK (elapsed_ms >= 0),
    observed_wall_ms INTEGER,
    observed_uptime_ms INTEGER,
    state TEXT NOT NULL CHECK (state IN ('held', 'restoring', 'restored', 'purge_pending', 'purged')),
    CHECK (expires_at = deleted_at + 604800000)
  );
  CREATE INDEX trash_expiry ON trash(root_id, state, expires_at);
  CREATE UNIQUE INDEX trash_held_path ON trash(root_id, trash_locator)
    WHERE state IN ('held', 'restoring', 'purge_pending');
  CREATE TABLE trash_members (
    trash_id TEXT NOT NULL REFERENCES trash(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    previous_state TEXT NOT NULL CHECK (previous_state IN ('active', 'inaccessible', 'missing_pending')),
    PRIMARY KEY (trash_id, item_id)
  );
`;

// The phase 5 journal already owns these files. Copy only committed evidence, without
// interpreting an incomplete stage as a missing original.
export const adoptArchivedTrash = `
  INSERT OR IGNORE INTO trash (id, root_id, item_id, original_locator, trash_locator, fingerprint, deleted_at, expires_at, state)
  SELECT step.id, op.root_id, step.item_id, step.source_locator, step.destination_locator,
         step.expected_fingerprint, op.updated_at, op.updated_at + 604800000, 'held'
  FROM operation_items AS step JOIN operations AS op ON op.id = step.operation_id
  JOIN items AS item ON item.id = step.item_id AND item.root_id = op.root_id
  WHERE op.kind = 'archive_retire' AND step.state = 'committed' AND step.verified = 1
    AND step.expected_fingerprint IS NOT NULL AND item.state = 'trashed';
  INSERT OR IGNORE INTO trash_members (trash_id, item_id, previous_state)
  SELECT trash.id, trash.item_id, 'active' FROM trash JOIN operation_items step ON step.id = trash.id
  JOIN operations op ON op.id = step.operation_id
  WHERE op.kind = 'archive_retire' AND trash.state = 'held';
`;

// Older versions retained terminal trash rows after the file operation completed.
export const removeLegacyFinishedTrash = `
  DELETE FROM trash_members WHERE trash_id IN (SELECT id FROM trash WHERE state IN ('restored', 'purged'));
  DELETE FROM trash WHERE state IN ('restored', 'purged');
`;
