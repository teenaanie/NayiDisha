-- 025: Conversation coach, phase 2: rubric, evaluation and report.
--
--   * conv_rubric_version: the rubric as configuration, with the same draft,
--     review, publish life cycle as a topic; a published version is immutable.
--   * conv_evaluation: one row per assessment attempt, holding what the evaluator
--     said (kept as a trace, checklist A10), the score, and the report. It lives
--     and dies with its session (retention deletes it with the transcript).
--   * a session pins the rubric version it was started under, and moves through
--     completed -> evaluating -> reported (or evaluation_failed).

CREATE TABLE rp.conv_rubric_version (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES rp.tenant(id),
  rubric_id    TEXT NOT NULL,
  version      TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('draft','in_review','published','retired')),
  config       JSONB NOT NULL,
  config_hash  TEXT NOT NULL,
  created_by   UUID NOT NULL,
  submitted_by UUID,
  published_by UUID,
  review_note  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  retired_at   TIMESTAMPTZ,
  UNIQUE (tenant_id, rubric_id, version),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX uq_conv_open_rubric_draft ON rp.conv_rubric_version(tenant_id, rubric_id) WHERE status IN ('draft','in_review');

CREATE FUNCTION rp.conv_forbid_published_rubric_edit() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('published','retired') AND (
       NEW.config IS DISTINCT FROM OLD.config OR NEW.config_hash IS DISTINCT FROM OLD.config_hash
    OR NEW.version IS DISTINCT FROM OLD.version OR NEW.rubric_id IS DISTINCT FROM OLD.rubric_id) THEN
    RAISE EXCEPTION 'Published rubric versions are immutable; create a new version.';
  END IF;
  IF OLD.status = 'retired' AND NEW.status <> 'retired' THEN
    RAISE EXCEPTION 'A retired rubric version cannot be republished.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_conv_rubric_immutable BEFORE UPDATE ON rp.conv_rubric_version
  FOR EACH ROW EXECUTE FUNCTION rp.conv_forbid_published_rubric_edit();

ALTER TABLE rp.conv_session ADD COLUMN rubric_version_id UUID;
ALTER TABLE rp.conv_session ADD COLUMN rubric_version TEXT;
ALTER TABLE rp.conv_session ADD FOREIGN KEY (tenant_id, rubric_version_id) REFERENCES rp.conv_rubric_version(tenant_id, id);
ALTER TABLE rp.conv_session DROP CONSTRAINT conv_session_state_check;
ALTER TABLE rp.conv_session ADD CONSTRAINT conv_session_state_check
  CHECK (state IN ('active','completed','abandoned','evaluating','reported','evaluation_failed'));

CREATE TABLE rp.conv_evaluation (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  session_id       UUID NOT NULL,
  attempt          INT NOT NULL DEFAULT 1,
  status           TEXT NOT NULL CHECK (status IN ('running','succeeded','insufficient','failed')),
  rubric_version   TEXT,
  prompt_version   TEXT,
  provider         TEXT,
  model            TEXT,
  attempts_log     JSONB NOT NULL DEFAULT '[]',   -- per model attempt: errors, dropped findings, raw output (trace; deleted with the session)
  candidate        JSONB,                         -- the accepted, validated evaluator output (with internal turn refs)
  score            JSONB,
  report           JSONB,                         -- what the learner, their manager and operations read
  error            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at     TIMESTAMPTZ,
  UNIQUE (session_id, attempt),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES rp.conv_session(tenant_id, id)
);

ALTER TABLE rp.job DROP CONSTRAINT job_kind_check;
ALTER TABLE rp.job ADD CONSTRAINT job_kind_check CHECK (kind IN ('customer_turn','evaluate','coach','project_analytics','conv_evaluate'));
