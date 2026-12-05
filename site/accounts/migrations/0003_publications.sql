CREATE TABLE publications (
  id TEXT PRIMARY KEY NOT NULL,
  sketch_id TEXT NOT NULL REFERENCES private_sketches(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  base_revision_id TEXT NOT NULL UNIQUE,
  author TEXT NOT NULL,
  license TEXT NOT NULL,
  preview TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'unpublished', 'removed')),
  created_at INTEGER NOT NULL,
  CHECK ((status = 'active') = (preview IS NOT NULL)),
  UNIQUE (sketch_id, request_id),
  FOREIGN KEY (sketch_id, revision_id) REFERENCES private_sketch_revisions(sketch_id, id)
);

CREATE UNIQUE INDEX publications_active_sketch ON publications (sketch_id) WHERE status = 'active';

CREATE TRIGGER publications_snapshot_immutable BEFORE UPDATE OF
  id, sketch_id, revision_id, request_id, base_revision_id, author, license, created_at ON publications
BEGIN
  SELECT RAISE(ABORT, 'Publication snapshots are immutable');
END;

CREATE TRIGGER publications_withdrawal_only BEFORE UPDATE OF preview, status ON publications
  WHEN OLD.status <> 'active' OR NEW.status = 'active'
BEGIN
  SELECT RAISE(ABORT, 'Only active publications may be withdrawn');
END;

CREATE TABLE publication_hearts (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  publication_id TEXT NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  PRIMARY KEY (account_id, publication_id)
);

CREATE INDEX publication_hearts_publication ON publication_hearts (publication_id);

CREATE TABLE publication_reports (
  id TEXT PRIMARY KEY NOT NULL,
  publication_id TEXT NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
