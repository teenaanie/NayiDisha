-- 024: Conversation coach, phase 1 (docs/conversation).
--
-- Lives in the `rp` schema so it shares tenants, roles, teams, jobs and audit
-- with the practice coach. Only what phase 1 needs is created here; the
-- rubric, evaluation and report tables arrive with phase 2.
--
-- Integrity carried by the database:
--   * a published topic version never changes (trigger);
--   * a committed turn never changes, except the learner's "that is not what I
--     said" flag, which may only go from false to true (trigger);
--   * (session_id, sequence) and (session_id, client_message_id) are unique;
--   * child rows reference their parent through (tenant_id, id).

CREATE TABLE rp.conv_topic_version (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES rp.tenant(id),
  topic_id     TEXT NOT NULL,
  version      TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('draft','in_review','published','retired')),
  bundle       JSONB NOT NULL,
  bundle_hash  TEXT NOT NULL,
  created_by   UUID NOT NULL,
  submitted_by UUID,
  published_by UUID,
  review_note  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  retired_at   TIMESTAMPTZ,
  UNIQUE (tenant_id, topic_id, version),
  UNIQUE (tenant_id, id)
);
-- One open draft per topic.
CREATE UNIQUE INDEX uq_conv_open_topic_draft ON rp.conv_topic_version(tenant_id, topic_id) WHERE status IN ('draft','in_review');

CREATE FUNCTION rp.conv_forbid_published_edit() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('published','retired') AND (
       NEW.bundle IS DISTINCT FROM OLD.bundle OR NEW.bundle_hash IS DISTINCT FROM OLD.bundle_hash
    OR NEW.version IS DISTINCT FROM OLD.version OR NEW.topic_id IS DISTINCT FROM OLD.topic_id) THEN
    RAISE EXCEPTION 'Published topic versions are immutable; create a new version.';
  END IF;
  IF OLD.status = 'retired' AND NEW.status <> 'retired' THEN
    RAISE EXCEPTION 'A retired topic version cannot be republished.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_conv_topic_immutable BEFORE UPDATE ON rp.conv_topic_version
  FOR EACH ROW EXECUTE FUNCTION rp.conv_forbid_published_edit();

CREATE TABLE rp.conv_session (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL,
  learner_id         UUID NOT NULL,
  topic_version_id   UUID NOT NULL,
  topic_id           TEXT NOT NULL,
  topic_version      TEXT NOT NULL,
  bundle_hash        TEXT NOT NULL,
  prompt_version     TEXT NOT NULL,        -- "<template id>@<digest>" (A5)
  engine_version     TEXT NOT NULL,
  state              TEXT NOT NULL CHECK (state IN ('active','completed','abandoned')),
  profile            JSONB NOT NULL DEFAULT '{}',   -- optional pre-brief answers (degree, year, job interest)
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at       TIMESTAMPTZ,
  elapsed_ms         BIGINT NOT NULL DEFAULT 0,
  learner_turn_count INT NOT NULL DEFAULT 0,
  pending_since      TIMESTAMPTZ,          -- set while a partner reply is being made; stale after 60 s
  metrics            JSONB,                -- speaking metrics, computed in code at finish
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, learner_id) REFERENCES rp.app_user(tenant_id, id),
  FOREIGN KEY (tenant_id, topic_version_id) REFERENCES rp.conv_topic_version(tenant_id, id)
);
CREATE INDEX idx_conv_session_learner ON rp.conv_session(tenant_id, learner_id, started_at DESC);
-- A learner has at most one active conversation per topic: starting again resumes it.
CREATE UNIQUE INDEX uq_conv_one_active ON rp.conv_session(tenant_id, learner_id, topic_id) WHERE state = 'active';

CREATE TABLE rp.conv_turn (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL,
  session_id        UUID NOT NULL,
  sequence          INT NOT NULL CHECK (sequence >= 0),
  speaker           TEXT NOT NULL CHECK (speaker IN ('learner','partner')),
  text              TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  elapsed_ms        BIGINT NOT NULL,       -- since the session started, from the server clock
  client_message_id TEXT,
  input_mode        TEXT NOT NULL DEFAULT 'text' CHECK (input_mode IN ('voice','text','system')),
  speech_provider   TEXT,                  -- which recogniser produced a voice transcript
  disputed          BOOLEAN NOT NULL DEFAULT FALSE,   -- learner says the transcript is not what they said
  origin            TEXT NOT NULL CHECK (origin IN ('live','opening','fallback')),
  generation        JSONB,                 -- partner turns: phase, move, subtopic, attempts, provider, model, latency
  UNIQUE (session_id, sequence),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES rp.conv_session(tenant_id, id)
);
CREATE UNIQUE INDEX uq_conv_turn_client_msg ON rp.conv_turn(session_id, client_message_id) WHERE client_message_id IS NOT NULL;

-- Committed speech is evidence. The one allowed change is raising the dispute flag.
CREATE FUNCTION rp.conv_forbid_turn_update() RETURNS trigger AS $$
BEGIN
  IF NEW.text IS DISTINCT FROM OLD.text OR NEW.sequence IS DISTINCT FROM OLD.sequence OR NEW.speaker IS DISTINCT FROM OLD.speaker
     OR NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.elapsed_ms IS DISTINCT FROM OLD.elapsed_ms
     OR NEW.input_mode IS DISTINCT FROM OLD.input_mode OR NEW.generation IS DISTINCT FROM OLD.generation
     OR (OLD.disputed AND NOT NEW.disputed) THEN
    RAISE EXCEPTION 'Committed turns are immutable.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_conv_turn_immutable BEFORE UPDATE ON rp.conv_turn FOR EACH ROW EXECUTE FUNCTION rp.conv_forbid_turn_update();
