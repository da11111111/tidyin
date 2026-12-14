export const mediaSchema = `
  CREATE TABLE favorites (
    item_id TEXT PRIMARY KEY NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE playback_histories (
    item_id TEXT PRIMARY KEY NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    position_ms INTEGER NOT NULL CHECK (position_ms >= 0),
    duration_ms INTEGER CHECK (duration_ms >= 0),
    last_played_at INTEGER NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1))
  );
  CREATE INDEX playback_history_last_played ON playback_histories(last_played_at);
  CREATE TABLE covers (
    owner_id TEXT PRIMARY KEY NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    source_id TEXT REFERENCES items(id) ON DELETE SET NULL,
    mode TEXT NOT NULL CHECK (mode IN ('auto', 'manual')),
    frame_ms INTEGER CHECK (frame_ms >= 0),
    asset_key TEXT
  );
  CREATE TABLE thumbnails (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    revision TEXT NOT NULL,
    variant TEXT NOT NULL,
    cache_key TEXT NOT NULL,
    bytes INTEGER NOT NULL CHECK (bytes >= 0),
    accessed_at INTEGER NOT NULL,
    PRIMARY KEY (item_id, revision, variant)
  );
  CREATE INDEX thumbnails_accessed_at ON thumbnails(accessed_at);
`;
