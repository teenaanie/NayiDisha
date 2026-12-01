# Conversation coach

**Documents:** [OWNER_GUIDE.md](OWNER_GUIDE.md) (test it once; go live step by step) · [PILOT_READINESS.md](PILOT_READINESS.md) (audit, blockers, pilot plan) · [AI_COACH_PARITY.md](AI_COACH_PARITY.md) (against the AI Coach's best practices) · [RUNBOOK.md](RUNBOOK.md) (day-to-day operation).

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

Not built yet: the budget guard (undecided), a price admin screen, and the pilot calibration of the level bands.

## Phase 3 (built): learner screens and voice
| Screen | Where |
|---|---|
| Topic picker and "my conversations" | `/converse` (`src/app/converse/page.tsx`) |
| Pre-brief: what will happen, that text cannot be edited and who can read it, voice consent, optional profile, microphone check | `/converse/t/[topicId]` |
| The conversation: hands-free loop, live captions, flag a line, timer, finish | `/converse/s/[id]` (`conversation-client.tsx`) |
| Report: result and level, skills, what went well, what to work on, patterns, words to try, goal, numbers, earlier results | `/converse/s/[id]/report` |
| HTTP API for these screens | `src/app/api/converse/[...path]/route.ts` |
| Server speech (Sarvam) and voice notice | `src/modules/conversation/voice.ts` |

**How a spoken turn works.** Maya speaks (browser voice, or Sarvam when `SARVAM_API_KEY` is set) and the microphone opens by itself when she has finished. The words recognised appear as a live caption. About two seconds of silence ends the answer, which is sent exactly as heard. Nothing the learner says can be edited: there is no text box in voice mode, and the stored line cannot be changed. A wrong line is flagged with "that is not what I said": it stays visible to operations but is left out of vocabulary and grammar findings. A learner who prefers or needs to can switch to typing at any time; typing is also the fallback when there is no microphone, no consent, or no speech support (Chrome, Edge and Safari have it). Audio is never stored.

**Limits to know.**
- The silence rule needs the recogniser to show words as they come. With Sarvam on a phone there is no live preview, so the answer is ended by tapping the stop button.
- Starting a conversation needs one tap ("Start talking"), because browsers do not play sound or open the microphone on a page until the user has acted on it.
- The conversation page reuses the practice coach's voice hook (`src/app/roleplay/s/[id]/voice.tsx`) with a different API base; its `say()` now resolves when the speech has finished.
- The browser tests use a fake speech recogniser and a fake microphone (`e2e/converse.spec.ts`). Real speech recognition has not been tried.

## Phase 4 (built): managers and operations
| Screen | Who | Where |
|---|---|---|
| Team conversations: team summary (counts, average result, band mix, skill averages, lines flagged), filterable list, open any conversation to read the transcript and report | managers (their own teams); operations (all teams) | `/converse/team` |
| Conversations: every learner in the tenant, with team, result, flagged lines and partner fallbacks; filters by team, topic, status, name and date | operations | `/ops/conversations` |
| One conversation in full: report, transcript with how each partner reply was made, every assessment attempt (rubric, prompt, model, errors), retry of a failed assessment, and its cost | operations | `/ops/conversations/[id]` |
| Cost by week and month, by model, by job and by purpose; per-conversation cost; CSV | operations | `/ops/conversations/cost` |
| Topics and rubric: list versions, view one as JSON, paste a new version, submit, publish (a different person), send back with a note, discard a draft | authors, reviewers, operations | `/ops/conversations/content` |

Code: `oversight.ts` (lists, team summary, trace), `cost.ts`, `content.ts`, `src/app/converse/team`, `src/app/ops/conversations`.

**Who sees what.** Individual transcripts, scores and reports are readable by the learner, their team's manager and operations (the owner's decision), so there is no small-group hiding. A manager sees only the teams they manage: a team filter can narrow what a role allows, never widen it. Anyone else gets 403 on lists and 404 on a single conversation. The technical trace, the cost and the assessment retry are operations only. Learners are told all of this before they start.

**Cost.** Weeks run Monday to Sunday and months are calendar months, in India time. Live spend is what a conversation cost; tests, evaluation runs and retried assessments are shown apart. Cost per conversation is live cost over distinct live conversations (a conversation that runs past midnight counts in both days' weeks only if it crosses a week boundary). A model with no price is counted and named, never guessed. The page shows nothing until a real model records usage: the offline mock records none.

## Pilot toolset (built after phase 4)
The pilot-readiness audit, blockers and plan are in [PILOT_READINESS.md](PILOT_READINESS.md). The tools it relies on:

| Tool | What it does | Where |
|---|---|---|
| Pause switch | Stops new conversations and turns at once with a calm message; work is kept; finished conversations wait to be assessed and resume without failing. Audited. | `/ops/conversations`, `controls.ts` |
| Offline-mock warning | Operations pages say plainly when the AI is the mock (no `RP_PROVIDER` set) | `/ops/conversations`, `aiMode()` |
| Blind grading | A teacher scores a conversation 1 to 5 per skill without seeing the AI's result or the learner's name. It lives at `/converse/grade` so a teacher with only the reviewer role can use it and cannot reach any page that shows the AI's scores | `/converse/grade`, `grading.ts` |
| Calibration report | AI against teachers: band agreement, error per skill, teacher agreement, a verdict against the targets, CSV | `/ops/conversations/calibration` |
| Learner erasure | An erasure request now also removes the learner's practice-coach and conversation data and anonymises their account | `eraseLearner` in `retention.ts`, called from `lifecycle` |
| Later topic packs | Team, learning, technology, home town, job: published with the first three (8 in all) | `content/topics/` |
| Daily call budget | The tenant's daily provider call budget (as in the practice coach) also limits conversation calls: over budget, replies use the pack's question and assessments wait | `spendProviderBudget` |
| Load test | N learners at once against the local database with the mock | `npm run cv:load` |

## Cost tracking
The conversation coach uses the app's shared AI usage meter (`app.ai_usage`, one row per paid call, priced when read from `src/modules/ai-usage/prices.ts`). Owner decisions (30 Nov 2026): extend the shared table rather than make a separate one; show rupees first, dollars beside; operations only see cost; the budget guard is undecided (see below).

**Built: tagging (migration 026).** Each call now records the tenant, the conversation, the job (`partner`, `evaluate`), the exact prompt version and a purpose: `live`, `test`, `eval` or `rescore`. A retried assessment is a `rescore`; the evaluation-set runner is `eval`. A bad id never loses a row. Ids have no foreign key, so cost history survives the deletion of a transcript, and they carry no personal data. Calls are metered under `conversation.partner` and `conversation.evaluate`. Speech-to-text and read-aloud (`conversation.stt`, `conversation.tts`) are tagged when voice arrives in phase 3.

**Built (phase 4): the cost page** (`/ops/conversations/cost`, operations only):
- Weekly (Monday to Sunday) and monthly (calendar month) tables in India time: conversations, calls, tokens and cost, split by model and by job, with cost per conversation and per minute and a comparison with the previous period.
- Average cost per conversation by model, for choosing between models.
- A cost card on each conversation (partner replies, assessment, voice, models used) and a recent-calls log with prompt version, tokens, delay, status and cost.
- Failed calls and how often the partner used its fallback line, by model.
- CSV export of the weekly and monthly figures. Test, eval and rescore spend shown apart from live spend.
- A "typical cost of a 15-minute conversation" figure, only from measured pilot data.

**Undecided: a budget guard.** A monthly rupee budget per tenant, with a warning banner at 80% and 100%. Optionally, at 100% the partner stops calling the model and uses the pack's own questions, with a calm message to learners.

Prices: Sarvam prices are deliberately not in the default list and must be added in rupees through `AI_PRICES`; any model without a price shows as "no price". Moving prices into an admin screen is a later step.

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

## Speaking habits: fillers, repeats, pauses and pace (migration 028, prompt `conv_assess_v2`)

The report has a "How you speak" section, worked out in code from the saved turns (the model does not write it):

| What | How it is found | Limits |
|---|---|---|
| Filler phrases ("you know", "I mean", "basically", "kind of"...) | Whole-phrase match in the learner's own lines; items used twice or more are listed | "like" is not counted: as a verb it is correct and a transcript cannot tell the two apart |
| "um", "uh", "er", "hmm" | Counted if the speech recogniser kept them | Most recognisers drop them, so the count can be low. The report says so |
| The same word twice in a row ("sure sure") | Immediate repeats, apart from real English ("had had", "that that") | |
| Starting answers the same way | 3 or more answers that begin with the same stock word ("sure", "okay", "yeah"...) | |
| Wait before answering, long pauses (over 5 s), words a minute | The browser times each spoken answer (`delay_ms`, `speak_ms`) and sends it with the answer. No audio is stored | Only spoken answers. A typed answer, or a device that gives no timing, shows "not measured", never a zero. Words a minute is only taken from answers of at least 2 s and 5 words. The learner's own device clock: it coaches, it never caps or changes a score |

The assessor is told these numbers are evidence for Fluency (many fillers or a long average wait argue against a high score) and not to repeat them. A line the learner marked "not what I said" is left out of the filler and repeat counts.

Next step, not built: Sarvam `verbatim` mode with word timestamps would keep real "um"/"uh" and stretched sounds and find pauses inside an answer. It needs `saaras:v4`, works only for learners on the Sarvam path, and should be tried on about ten real recordings first.


## Practice accounts: sign in by emailed code (migration 029)

A separate door for people outside the candidate journey: `/practice`. They enter an email, get a 6-digit code, and reach **only** the conversation coach (their own conversations and reports). There is no password.

| Rule | Detail |
|---|---|
| Code | 6 digits by email; valid 10 minutes; works once; locked after 5 wrong tries; stored only as a keyed hash; a new code replaces the old |
| Limits on asking | One code per address per 30 seconds, 5 per address per hour, 20 per network address per hour; a daily cap on new accounts (default 200); operations can close new sign-ups |
| No guessing who has an account | The reply is the same for a known and an unknown address; a switched-off account is sent nothing |
| What the account is | A learner with no team and no other role; its own signed cookie (`rp_pub`), read only by the conversation coach pages and `/api/converse`. The rest of the app does not know it |
| How many conversations | Default 3 (tenant setting). Operations can add, set an exact number (0 to 100) or return to the default, per person. Counted: every conversation except an abandoned one with fewer than 4 answers, so a false start is free but an unfinished one counts. A conversation already begun can always be resumed |
| Who it applies to | Practice accounts only. Candidates from the journey are not limited |
| Operations screen | `/ops/conversations/people`: each person's email, joined, last conversation, conversations used, limit, AI calls, cost (live spend, rupees); defaults; open/close sign-ups; +1/+3/+5, set, switch off, erase. Every change is audited |
| Email | `MAIL_PROVIDER=resend` with `RESEND_API_KEY` and `MAIL_FROM`. `outbox` is an offline test sender (refused in production). With neither, the page says email sign-in is not available |
| Erasure | Operations can erase a person: conversations, consent, email and codes; the address can then sign up afresh |

Not built: sign-in with a link instead of a code, per-person notes, and automatic emails when a person runs out.
