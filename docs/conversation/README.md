# Conversation coach

A learner has a spoken, 15-minute English conversation with an AI partner on a curated topic, then gets a rubric-based report. Audience: job seekers of every kind, including final-year students of regional colleges (engineering, BCA and others), levels A2 to C1.

It is a separate module (`src/modules/conversation/`) that reuses the practice coach's platform: tenants and roles (`rp.membership`, `rp.team_membership`), the provider interface, audit, metrics, rate limits, retention and the usage meter. It does **not** use the scenario or disclosure engine, because there are no hidden facts to guard.

## Decisions (owner, 30 Nov 2026)
- Voice-first. The learner sees live captions of what was heard but **cannot edit** them. A per-turn "that is not what I said" flag exists; flagged turns are left out of vocabulary and grammar findings.
- Curated, reviewed topic catalogue only (no learner-typed topics).
- One rubric to start, stored as configuration (phase 2).
- Managers (their team) and operations (everyone in the tenant) can read transcripts, scores and details. Learners are told before they start.

## Phase 1 (built): topics, partner, sessions
| Piece | Where |
|---|---|
| Topic pack contract and validator | `contracts.ts` |
| Topic registry: draft, review, publish (author and reviewer must differ) | `service.ts`, table `rp.conv_topic_version` |
| Conversation director: pacing in code (warm-up, main, wrap-up, hard stop at 17 min) | `director.ts` |
| Partner: one model call per turn, validator, one retry, fallback line from the pack | `partner.ts`, `prompt-converse-v1.ts`, `mock-partner.ts` |
| Speaking metrics, computed in code | `metrics.ts` |
| Sessions and turns: idempotent, one reply in flight, server clock, idle expiry (10 min) | `service.ts`, tables `rp.conv_session`, `rp.conv_turn` |
| Seed packs | `content/topics/<ID>/pack.json`, `npm run cv:seed` |
| Tests | `scripts/conversation-tests.ts`, `npm run test:conversation` |

Not built yet: rubric, evaluator and report (phase 2); learner UI and voice (phase 3); manager and ops screens, topic admin, cost view (phase 4).

## Writing a topic pack
A pack is one JSON file: `topic` (id, version, title, category, levels, summary, learner brief, target minutes), `persona`, `opening` and `closing` (each exactly one question), 3 to 10 `subtopics` (each with an `ask`, 1 to 6 `follow_ups`, optional `talking_points`), `vocabulary` (5 to 40 terms with examples) and `guardrails`. The validator names each wrong field by path. A published version is immutable: change the content, bump `topic.version`.

## Running it
```bash
DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_t npm run -s db:migrate
DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_t npm run -s cv:seed
```
Never run these against `.env.local` (the live Supabase database). In production, seed packs only after the deploy of the merge commit is READY.

Environment: the partner uses `RP_PROVIDER` and `RP_LLM_*` like the practice coach; `RP_LLM_MODEL_CONVERSE` picks a faster model for it. Cost lines appear in the usage meter as `conversation.partner`.

## Known risks handled by process
| Risk | Who acts | What they do |
|---|---|---|
| AI provider credit runs out | Owner | Top up in the provider console; the partner falls back to the pack's own questions meanwhile |
| Learner data request | Operations | Run the retention purge or erase the learner's conversations |
| Rubric and level bands need sign-off | Owner | After the pilot, compare with human grading before levels are shown |
