-- 032: Hindi Tutor lesson quizzes (/hinditutor quiz on a school lesson).
--
-- A quiz pack is one school lesson's questions as data (questions, right answers and key ideas in Hindi, Roman and English), published
-- as immutable versions like the day-packs but in their own table, so the course and its days are untouched. A child takes the quiz as
-- an attempt; each answer is saved as text (never audio) with the feedback she was shown. The result is computed in code when she
-- finishes, so no new background job kind is needed.

CREATE TABLE rp.ht_quiz_version (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES rp.tenant(id),
  quiz_id      TEXT NOT NULL,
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
  UNIQUE (tenant_id, quiz_id, version)
);
CREATE UNIQUE INDEX ht_quiz_one_draft ON rp.ht_quiz_version (tenant_id, quiz_id) WHERE status IN ('draft','in_review');

CREATE TABLE rp.ht_quiz_attempt (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES rp.tenant(id),
  parent_id        UUID NOT NULL REFERENCES rp.ht_parent(id),
  child_id         UUID NOT NULL REFERENCES rp.ht_child(id),
  quiz_version_id  UUID NOT NULL REFERENCES rp.ht_quiz_version(id),
  state            TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','completed','abandoned')),
  progress         JSONB NOT NULL,                          -- where she is and what each question earned (versioned, like the director)
  summary          JSONB,                                   -- the finished result, written once when she finishes
  engine_version   TEXT NOT NULL,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at     TIMESTAMPTZ,
  UNIQUE (tenant_id, id)
);
CREATE INDEX ht_quiz_attempt_child_idx ON rp.ht_quiz_attempt (child_id, started_at DESC);

CREATE TABLE rp.ht_quiz_answer (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL,
  attempt_id        UUID NOT NULL REFERENCES rp.ht_quiz_attempt(id) ON DELETE CASCADE,
  sequence          INT NOT NULL,
  question_id       TEXT NOT NULL,
  round             INT NOT NULL DEFAULT 0,
  text              TEXT NOT NULL,                          -- what was said or typed (as recognised for speech)
  input_mode        TEXT NOT NULL DEFAULT 'text' CHECK (input_mode IN ('voice','text','choice','skip')),
  speech_provider   TEXT,
  status            TEXT NOT NULL,                          -- got | part | not_yet | talked | skipped
  feedback          JSONB NOT NULL,                         -- exactly what she was shown, so a retry of the same message shows the same
  model_used        BOOLEAN NOT NULL DEFAULT false,
  client_message_id TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, sequence),
  UNIQUE (attempt_id, client_message_id)
);
