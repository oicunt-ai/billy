BEGIN;
CREATE SCHEMA billy_auth;
CREATE TABLE billy_auth.flows (
  digest text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('login', 'logout')),
  browser text NOT NULL,
  sealed text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE billy_auth.sessions (
  digest text PRIMARY KEY,
  sealed text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX ON billy_auth.flows (expires_at);
CREATE INDEX ON billy_auth.sessions (expires_at);
COMMIT;
