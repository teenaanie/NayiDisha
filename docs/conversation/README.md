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

## Phase 2 (built): rubric, evaluator, report
| Piece | Where |
|---|---|
| Rubric as configuration: dimensions with anchors for 1 to 5, metric caps, bands, evidence rules. Draft, review, publish like a topic | `rubric.ts`, `content/rubrics/CONV_COMM/rubric.json`, table `rp.conv_rubric_version` |
| Scoring in code: the model proposes 1 to 5 per dimension, metric caps can lower it, weighted percent and band are integer arithmetic | `rubric.ts` `scoreSession` |
| Evaluator: one separate model call over the frozen transcript; every quote must be the learner's own words from a reliable turn; grammar patterns need repeats from different turns; one repair try | `evaluator.ts`, `prompt-assess-v1.ts`, `mock-evaluator.ts` |
| Report: strengths, improvements with a better version, grammar patterns, vocabulary to try, next goal, trend. No turn numbers | `report.ts` |
| Assessment job (`conv_evaluate`), report access, operator retry | `assess.ts`, table `rp.conv_evaluation` |
| Evaluation set and runner | `content/eval/conversation/cases.json`, `npm run cv:eval` |

How a conversation becomes a report: finish queues one job. The job freezes the turns, recomputes the metrics (including "not what I said" flags), and checks there is enough speech (4 learner turns and 40 words by default; otherwise the report has the measurements and no score). It then calls the evaluator, validates the output, scores it in code and stores the report. If the evaluator cannot produce valid output the session becomes `evaluation_failed`; the learner sees a calm message and operations can retry. A conversation keeps the rubric version it started under.

**Evaluation set.** The 12 cases are synthetic, written and graded by the author of phase 2, not by human assessors. Treat them as a baseline for teachers to correct in the pilot. On the offline mock evaluator (which only reads the measurements) the band agrees on 7 of 12 cases; the mock is a pipeline test, not a judge. Run `npm run cv:eval` with a real model (`RP_PROVIDER=openai_compatible`, costs money) before switching models, prompts or the rubric, and compare with the previous run. The band cut-offs (35, 60, 85) are placeholders until they are calibrated against human grading.

Not built yet: learner UI and voice (phase 3); manager and ops screens, topic and rubric admin, cost view (phase 4).

## Writing a topic pack
A pack is one JSON file: `topic` (id, version, title, category, levels, summary, learner brief, target minutes), `persona`, `opening` and `closing` (each exactly one question), 3 to 10 `subtopics` (each with an `ask`, 1 to 6 `follow_ups`, optional `talking_points`), `vocabulary` (5 to 40 terms with examples) and `guardrails`. The validator names each wrong field by path. A published version is immutable: change the content, bump `topic.version`.

## Running it
```bash
DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_t npm run -s db:migrate
DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_t npm run -s cv:seed
```
Never run these against `.env.local` (the live Supabase database). In production, seed packs only after the deploy of the merge commit is READY.

Environment: the partner and the evaluator use `RP_PROVIDER` and `RP_LLM_*` like the practice coach; `RP_LLM_MODEL_CONVERSE` picks a faster model for the partner, and the evaluator uses `RP_LLM_MODEL_EVALUATOR` if set. Cost lines appear in the usage meter as `conversation.partner` and `conversation.evaluate`.

## Known risks handled by process
| Risk | Who acts | What they do |
|---|---|---|
| AI provider credit runs out | Owner | Top up in the provider console; the partner falls back to the pack's own questions meanwhile |
| Learner data request | Operations | Run the retention purge or erase the learner's conversations |
| Rubric and level bands need sign-off | Owner | After the pilot, compare with human grading before levels are shown |
