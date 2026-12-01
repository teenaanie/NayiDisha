-- 029: Conversation coach: sign-in by emailed code for people outside the candidate journey ("practice accounts").
--
-- A person enters an email, receives a 6-digit code, and gets a learner-only account: they reach the conversation
-- coach and nothing else. Operations set how many conversations each may have (a tenant default, or a number per
-- person). Codes are stored only as keyed hashes, expire in 10 minutes, work once and lock after 5 wrong tries.
-- The email address is kept so operations can find and help the person; it is deleted with the account.
CREATE TABLE rp.pub_account (
  user_id         UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  email           TEXT NOT NULL,
  email_hash      TEXT NOT NULL,
  session_limit   INT CHECK (session_limit BETWEEN 0 AND 100),     -- NULL: use the tenant default
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_sign_in_at TIMESTAMPTZ,
  UNIQUE (tenant_id, email_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES rp.app_user(tenant_id, id)
);

CREATE TABLE rp.pub_login_code (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES rp.tenant(id),
  email_hash  TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  ip_hash     TEXT,
  attempts    INT NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX pub_login_code_email_idx ON rp.pub_login_code (tenant_id, email_hash, created_at DESC);
CREATE INDEX pub_login_code_ip_idx ON rp.pub_login_code (tenant_id, ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;

-- Mail the offline test sender "sent". Written only when MAIL_PROVIDER=outbox outside production; a real sender never touches it.
CREATE TABLE rp.mail_outbox (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
