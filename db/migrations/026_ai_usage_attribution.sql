-- 026: say which conversation, tenant, prompt and purpose an AI call belongs to.
--
-- Until now a usage row said what was called and what it cost, but not for whom.
-- These columns are all optional for old callers; a row without them still counts.
--   * tenant_id / session_id: the conversation (or practice session) the call served. Plain ids with
--     no foreign key, so the cost history survives a retention purge of the transcript, and
--     they carry no personal data.
--   * job: what the call did inside its feature (partner reply, assessment, speech to text...).
--   * prompt_version: the exact prompt id and digest, to compare prompts and models by cost.
--   * purpose: live, test, eval or rescore. Test spend is labelled, never hidden or switched off
--     (checklist A6); a rescore is not the cost of the conversation itself.
ALTER TABLE app.ai_usage
  ADD COLUMN IF NOT EXISTS tenant_id      UUID,
  ADD COLUMN IF NOT EXISTS session_id     UUID,
  ADD COLUMN IF NOT EXISTS job            TEXT,
  ADD COLUMN IF NOT EXISTS prompt_version TEXT,
  ADD COLUMN IF NOT EXISTS purpose        TEXT NOT NULL DEFAULT 'live';
ALTER TABLE app.ai_usage ADD CONSTRAINT ai_usage_purpose_check CHECK (purpose IN ('live','test','eval','rescore'));
CREATE INDEX IF NOT EXISTS ai_usage_session_idx ON app.ai_usage (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_usage_feature_at_idx ON app.ai_usage (feature, at DESC);
