// Markers describe complete scans only. A local item mutation invalidates its
// containing directory; folder changes also invalidate that folder's subtree.
export const directorySnapshotSchema = `
  CREATE TABLE directory_snapshots (
    root_id TEXT NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    parent_id TEXT,
    label TEXT NOT NULL,
    directory_label TEXT,
    scanned_at INTEGER NOT NULL,
    PRIMARY KEY (root_id, path)
  );
  CREATE INDEX directory_snapshots_parent ON directory_snapshots(root_id, parent_id);
  CREATE TRIGGER snapshot_item_insert AFTER INSERT ON items BEGIN
    DELETE FROM directory_snapshots WHERE root_id = NEW.root_id AND parent_id IS NEW.parent_id;
  END;
  CREATE TRIGGER snapshot_item_delete AFTER DELETE ON items BEGIN
    DELETE FROM directory_snapshots WHERE root_id = OLD.root_id AND (
      parent_id IS OLD.parent_id OR
      (OLD.kind = 'folder' AND (path = OLD.relative_path OR
        substr(path, 1, length(OLD.relative_path) + 1) = OLD.relative_path || '/'))
    );
  END;
  CREATE TRIGGER snapshot_item_update AFTER UPDATE OF
    root_id, parent_id, name, relative_path, kind, provider_id, state, size_bytes, modified_at, display_name ON items
  WHEN OLD.root_id IS NOT NEW.root_id OR OLD.parent_id IS NOT NEW.parent_id OR
    OLD.name IS NOT NEW.name OR OLD.relative_path IS NOT NEW.relative_path OR
    OLD.kind IS NOT NEW.kind OR OLD.provider_id IS NOT NEW.provider_id OR OLD.state IS NOT NEW.state OR
    OLD.size_bytes IS NOT NEW.size_bytes OR OLD.modified_at IS NOT NEW.modified_at OR OLD.display_name IS NOT NEW.display_name
  BEGIN
    DELETE FROM directory_snapshots WHERE root_id = OLD.root_id AND (
      parent_id IS OLD.parent_id OR
      (OLD.kind = 'folder' AND (path = OLD.relative_path OR
        substr(path, 1, length(OLD.relative_path) + 1) = OLD.relative_path || '/'))
    );
    DELETE FROM directory_snapshots WHERE root_id = NEW.root_id AND parent_id IS NEW.parent_id;
  END;
  CREATE TRIGGER snapshot_root_access AFTER UPDATE OF access_state ON roots
  WHEN OLD.access_state IS NOT NEW.access_state BEGIN
    DELETE FROM directory_snapshots WHERE root_id = NEW.id;
  END;
`;
