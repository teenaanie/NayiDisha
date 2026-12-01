-- 027: Conversation coach: teachers' grades, for calibrating the AI's scores (docs/conversation, pilot).
--
-- A grader reads a finished conversation WITHOUT seeing the AI's scores and gives each rubric dimension a
-- 1 to 5. The percent and band are worked out in code from those scores (no metric caps: a person's
-- judgement is not capped by a measurement). One grade per grader per conversation; a grader may revise
-- their own. Grades are deleted with the conversation (retention and erasure), since a note may quote it.
CREATE TABLE rp.conv_human_grade (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  session_id     UUID NOT NULL,
  grader_id      UUID NOT NULL,
  rubric_version TEXT NOT NULL,                 -- "<rubric id>@<version>" the conversation was assessed under
  scores         JSONB NOT NULL,                -- {dimension id: 1..5}
  percent        INT NOT NULL CHECK (percent BETWEEN 0 AND 100),
  band_label     TEXT NOT NULL,
  note           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, grader_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES rp.conv_session(tenant_id, id),
  FOREIGN KEY (tenant_id, grader_id) REFERENCES rp.app_user(tenant_id, id)
);
CREATE INDEX idx_conv_human_grade_session ON rp.conv_human_grade(session_id);
