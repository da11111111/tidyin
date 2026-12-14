export const fileIndexSchema = `
  CREATE TABLE roots (
    id TEXT PRIMARY KEY NOT NULL,
    locator TEXT NOT NULL,
    provider TEXT NOT NULL,
    label TEXT NOT NULL,
    access_state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_scan_at INTEGER
  );
  CREATE TABLE items (
    id TEXT PRIMARY KEY NOT NULL,
    root_id TEXT NOT NULL REFERENCES roots(id),
    parent_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('folder', 'photo', 'video', 'archive', 'other')),
    name TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    provider_id TEXT,
    size_bytes INTEGER,
    modified_at INTEGER,
    added_at INTEGER NOT NULL,
    content_hash TEXT,
    fingerprint TEXT,
    state TEXT NOT NULL CHECK (state IN ('active', 'trashed', 'inaccessible', 'missing_pending')),
    scan_generation INTEGER NOT NULL,
    UNIQUE (root_id, id),
    FOREIGN KEY (root_id, parent_id) REFERENCES items(root_id, id)
  );
  CREATE UNIQUE INDEX items_active_path ON items(root_id, relative_path) WHERE state = 'active';
  CREATE INDEX items_parent ON items(root_id, parent_id, state, name);
  CREATE INDEX items_kind ON items(root_id, kind, state, added_at);
  CREATE INDEX items_modified ON items(root_id, modified_at);
  CREATE INDEX items_size ON items(root_id, size_bytes);
  CREATE INDEX items_provider ON items(root_id, provider_id);
  CREATE INDEX items_duplicate_candidates ON items(root_id, size_bytes, content_hash);

  CREATE TABLE operations (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    root_id TEXT NOT NULL REFERENCES roots(id),
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1))
  );
  CREATE TABLE operation_items (
    id TEXT PRIMARY KEY NOT NULL,
    operation_id TEXT NOT NULL REFERENCES operations(id),
    "order" INTEGER NOT NULL CHECK ("order" >= 1),
    item_id TEXT REFERENCES items(id),
    source_locator TEXT NOT NULL,
    destination_locator TEXT NOT NULL,
    temporary_locator TEXT,
    expected_fingerprint TEXT,
    verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
    state TEXT NOT NULL,
    error_code TEXT,
    UNIQUE (operation_id, "order")
  );
  CREATE INDEX operation_items_state ON operation_items(operation_id, state);
`;
