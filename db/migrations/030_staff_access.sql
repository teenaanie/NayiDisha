-- 030: Staff sign-in on the main page by emailed code, for people on a list an operator maintains.
--
-- Only an address on the list (and active) can get a code or sign in; everyone else gets the same "code sent" answer and
-- nothing arrives. A listed person gets the administrator access the demo password gave. A super admin maintains the list.
-- Codes are stored only as keyed hashes, expire in 10 minutes, work once and lock after 5 wrong tries (same rules as practice accounts).
CREATE TABLE app.staff_access (
  email           TEXT PRIMARY KEY CHECK (email = lower(email)),
  name            TEXT,
  is_super        BOOLEAN NOT NULL DEFAULT false,
  active          BOOLEAN NOT NULL DEFAULT true,
  added_by        TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_sign_in_at TIMESTAMPTZ
);

CREATE TABLE app.staff_login_code (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email_hash  TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  ip_hash     TEXT,
  attempts    INT NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX staff_login_code_email_idx ON app.staff_login_code (email_hash, created_at DESC);
CREATE INDEX staff_login_code_ip_idx ON app.staff_login_code (ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;

-- The first super admin, as the owner asked (30 Nov to 2 Dec 2026). Others are added from /ops/staff.
INSERT INTO app.staff_access (email, name, is_super, added_by) VALUES ('teena.anie9@gmail.com', 'Teena Anie', true, 'migration 030') ON CONFLICT DO NOTHING;
