CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY NOT NULL,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  display_name TEXT NOT NULL,
  UNIQUE (issuer, subject)
);

CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hearts (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  example_id TEXT NOT NULL,
  PRIMARY KEY (account_id, example_id)
);
CREATE INDEX IF NOT EXISTS hearts_example ON hearts (example_id);

CREATE TABLE IF NOT EXISTS account_flows (
  state TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  return_path TEXT NOT NULL,
  intent_kind TEXT,
  example_id TEXT,
  desired INTEGER CHECK (desired IN (0, 1)),
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_flows_expiry ON account_flows (expires_at);

CREATE TABLE IF NOT EXISTS account_returns (
  state TEXT PRIMARY KEY NOT NULL,
  session_hash TEXT NOT NULL REFERENCES account_sessions(token_hash) ON DELETE CASCADE,
  intent_kind TEXT NOT NULL CHECK (intent_kind IN ('fork', 'heart')),
  example_id TEXT,
  desired INTEGER CHECK (desired IN (0, 1)),
  expires_at INTEGER NOT NULL,
  applied_at INTEGER
);
CREATE INDEX IF NOT EXISTS account_returns_expiry ON account_returns (expires_at);
CREATE INDEX IF NOT EXISTS account_sessions_expiry ON account_sessions (expires_at);
