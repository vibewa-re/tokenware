CREATE TABLE members (
  id INTEGER PRIMARY KEY,
  -- Public: the page and the API show it.
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  -- SHA-256 of the push token. NULL once revoked.
  token_hash TEXT UNIQUE
);

-- One row per member, machine, day and model. Devices stay private: the API sums over them.
CREATE TABLE usage (
  date TEXT NOT NULL,
  model TEXT NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members (id),
  device TEXT NOT NULL,
  requests INTEGER NOT NULL,
  unpriced_requests INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL,
  cache_write_tokens INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  PRIMARY KEY (date, model, member_id, device)
) WITHOUT ROWID;
