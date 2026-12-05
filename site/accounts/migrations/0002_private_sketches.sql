CREATE TABLE catalog_revisions (
  id TEXT PRIMARY KEY NOT NULL,
  renderer_path TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  attribution TEXT
);

ALTER TABLE account_flows ADD COLUMN fork_revision_id TEXT REFERENCES catalog_revisions(id);
ALTER TABLE account_returns ADD COLUMN fork_revision_id TEXT REFERENCES catalog_revisions(id);

CREATE TABLE private_sketches (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  base_revision_id TEXT NOT NULL REFERENCES catalog_revisions(id),
  starting_revision_id TEXT NOT NULL,
  draft_revision_id TEXT NOT NULL,
  create_request_id TEXT NOT NULL,
  return_state TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, create_request_id),
  UNIQUE (return_state),
  FOREIGN KEY (id, starting_revision_id) REFERENCES private_sketch_revisions(sketch_id, id)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (id, draft_revision_id) REFERENCES private_sketch_revisions(sketch_id, id)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX private_sketches_account_updated ON private_sketches (account_id, updated_at DESC, id);

CREATE TABLE private_sketch_revisions (
  id TEXT PRIMARY KEY NOT NULL,
  sketch_id TEXT NOT NULL REFERENCES private_sketches(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('draft', 'checkpoint')),
  title TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (sketch_id, id),
  UNIQUE (sketch_id, request_id)
);

CREATE INDEX private_sketch_revisions_kind ON private_sketch_revisions (sketch_id, kind, created_at DESC, id);

CREATE TRIGGER catalog_revisions_immutable BEFORE UPDATE ON catalog_revisions
BEGIN
  SELECT RAISE(ABORT, 'Catalog revisions are immutable');
END;

CREATE TRIGGER private_sketch_revisions_immutable BEFORE UPDATE ON private_sketch_revisions
BEGIN
  SELECT RAISE(ABORT, 'Saved revisions are immutable');
END;
