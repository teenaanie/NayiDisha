-- 031: Hindi Tutor (/hinditutor): a spoken Hindi tutor for a child, with a parent who signs in by emailed code.
--
-- Parents are on a list an operator keeps (nobody can sign themselves up). A parent has child profiles; a child works through
-- day-packs in order (packs are data, published as versions, like the English topics). Each day is a short spoken session with a
-- coach and a descriptive report. Audio is never stored; only text. Codes are stored as keyed hashes (10 minutes, once, 5 tries).

CREATE TABLE rp.ht_parent (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES rp.tenant(id),
  email           TEXT NOT NULL CHECK (email = lower(email)),
  email_hash      TEXT NOT NULL,
  name            TEXT,
  user_id         UUID,                                   -- the platform user behind this parent, made at the first sign-in
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  added_by        TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_sign_in_at TIMESTAMPTZ,
  UNIQUE (tenant_id, email),
  UNIQUE (tenant_id, email_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES rp.app_user(tenant_id, id)
);

CREATE TABLE rp.ht_login_code (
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
CREATE INDEX ht_login_code_email_idx ON rp.ht_login_code (tenant_id, email_hash, created_at DESC);
CREATE INDEX ht_login_code_ip_idx ON rp.ht_login_code (tenant_id, ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;

CREATE TABLE rp.ht_child (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES rp.tenant(id),
  parent_id    UUID NOT NULL REFERENCES rp.ht_parent(id),
  display_name TEXT NOT NULL,                              -- the name she likes to be called; may be made up
  interests    TEXT,                                       -- free text, may be made up
  current_day  INT NOT NULL DEFAULT 1 CHECK (current_day BETWEEN 1 AND 365),
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX ht_child_parent_idx ON rp.ht_child (parent_id);

-- A day-pack is one lesson. Versions are immutable once published; a course is the published packs in day order.
CREATE TABLE rp.ht_pack_version (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES rp.tenant(id),
  pack_id      TEXT NOT NULL,
  day          INT NOT NULL CHECK (day BETWEEN 1 AND 365),
  version      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','published','retired')),
  bundle       JSONB NOT NULL,
  bundle_hash  TEXT NOT NULL,
  created_by   UUID,
  submitted_by UUID,
  published_by UUID,
  published_at TIMESTAMPTZ,
  review_note  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, pack_id, version)
);
CREATE UNIQUE INDEX ht_pack_one_draft ON rp.ht_pack_version (tenant_id, pack_id) WHERE status IN ('draft','in_review');
CREATE INDEX ht_pack_day_idx ON rp.ht_pack_version (tenant_id, day) WHERE status = 'published';

CREATE TABLE rp.ht_session (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES rp.tenant(id),
  parent_id      UUID NOT NULL REFERENCES rp.ht_parent(id),
  child_id       UUID NOT NULL REFERENCES rp.ht_child(id),
  pack_version_id UUID NOT NULL REFERENCES rp.ht_pack_version(id),
  day            INT NOT NULL,
  state          TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','completed','abandoned')),
  director       JSONB NOT NULL DEFAULT '{}',              -- where the session is: step, support rung, what has been observed
  prompt_version TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at   TIMESTAMPTZ,
  elapsed_ms     BIGINT NOT NULL DEFAULT 0,
  pending_since  TIMESTAMPTZ,
  UNIQUE (tenant_id, id)
);
CREATE INDEX ht_session_child_idx ON rp.ht_session (child_id, started_at DESC);

CREATE TABLE rp.ht_turn (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL,
  session_id   UUID NOT NULL REFERENCES rp.ht_session(id) ON DELETE CASCADE,
  sequence     INT NOT NULL,
  speaker      TEXT NOT NULL CHECK (speaker IN ('coach','child')),
  text         TEXT NOT NULL,                              -- what was said (Devanagari for the coach; as recognised for the child)
  coach        JSONB,                                      -- the coach line in all three forms: hindi, roman, english (coach turns)
  input_mode   TEXT NOT NULL DEFAULT 'text' CHECK (input_mode IN ('voice','text','choice','system')),
  step_id      TEXT,
  rung         TEXT,                                       -- coach turns: ask|repeat|choices|starter|model; child turns: the rung it answered on
  outcome      TEXT,                                       -- child turns: full|partial|none|help
  client_message_id TEXT,
  speech_provider TEXT,
  elapsed_ms   BIGINT NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, sequence),
  UNIQUE (session_id, client_message_id)
);

CREATE TABLE rp.ht_report (
  session_id   UUID PRIMARY KEY REFERENCES rp.ht_session(id) ON DELETE CASCADE,
  tenant_id    UUID NOT NULL,
  report       JSONB NOT NULL,
  enriched     BOOLEAN NOT NULL DEFAULT false,             -- true once the model's warm wording was added and checked
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Audio of the fixed phrases (the same for every learner), so it is made once. Never a learner's voice.
CREATE TABLE rp.ht_audio_cache (
  text_hash  TEXT PRIMARY KEY,
  wav_base64 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The report is made by the same job queue as the English coach's assessment.
ALTER TABLE rp.job DROP CONSTRAINT job_kind_check;
ALTER TABLE rp.job ADD CONSTRAINT job_kind_check CHECK (kind IN ('customer_turn','evaluate','coach','project_analytics','conv_evaluate','ht_report'));
