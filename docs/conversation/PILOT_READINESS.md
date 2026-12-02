# Conversation coach: pilot readiness

Written on 30 Nov 2026, after phases 1 to 4 were built and a full round of testing was run. It is the pre-launch audit from the build checklist, filled in from the code and configuration in this repository (not from memory), plus a plan for the pilot itself.

**Status codes:** ✅ done and evidenced · ⚠️ partly · ❌ not done · ➖ not relevant (reason given).

## 1. The verdict

**The software is ready for a supervised trial with the people building it. It is not ready for real learners yet.** Everything that can be built and tested on a developer machine is built and passing. What stands between the coach and a pilot is a set of things only the owner can decide or provide: real sign-in, a real AI provider and its terms, real speech tried on real phones, production rollout approval, and teachers' time for calibration.

### Blockers: nothing real goes out until these are done

| # | Blocker | Why it blocks | Who | Rough effort |
|---|---|---|---|---|
| B1 | **Real sign-in for pilot learners.** Candidates sign in with mobile and OTP, but the OTP provider is a simulator (`SimulatedOtpProvider`), and the app runs in `DEMO_MODE`. | Real learners cannot be given accounts that mean anything, and a conversation is personal data tied to a person. | Owner decides how pilot learners are identified: a real OTP/WhatsApp provider (needs an account, and DLT registration for SMS in India), or accounts created by operations and handed over. | Days, plus provider approval time |
| B2 | **The real AI, switched on and approved.** The partner is set up for **Gemini 3.5 Flash-Lite** (`gemini-3.5-flash-lite`: generally available since 21 Jul 2026, not retiring before July 2027, $0.30 in / $2.50 out per million tokens), the model the owner chose. Until the production settings are made (`OWNER_GUIDE.md`, part 2) the coach still runs on the offline mock. The assessor model is not decided (the AI Coach found Flash-Lite too lenient for scoring), nothing has been run on a live model, and Google's data terms for the plan in use have not been checked. | Learners' words would be sent to a third party. The mock's scores are rules on word counts, not judgement. | Owner picks provider and models; checklist items A2, A3, A18. | A day to wire and try; the terms check is the owner's |
| B3 | **A real conversation tried end to end on real devices.** All browser tests use a fake speech recogniser and a fake microphone. | Real recognition of Indian-accented English, real microphone permission prompts, iPhone Safari's weaker speech support, and real model delay are all unknown. | A person, with a phone each (Android Chrome, iPhone Safari) and a laptop (Chrome). | Half a day |
| B4 | **Production rollout, with the owner's approval of each step.** Migrations `024` to `027` are applied only to the local test database. The five stacked PRs (57 to 61) are open and unmerged. | Without the migrations the coach cannot run; with them applied before the code is deployed, nothing breaks (they only add). | Owner approves; see the runbook in section 6. | An hour, plus waiting for the deploy to be READY |
| B5 | **Teachers to grade, so the level bands can be checked.** The band cut-offs (35, 60, 85 percent) are placeholders, and the 12-case evaluation set was written and graded by the AI assistant, not by people. | Showing a learner "Intermediate (B1)" is a claim. It needs to match what a teacher would say. | The owner names two or three teachers, **each with their own login and the reviewer role** (the demo "operations" login is shared by everyone who uses it, so grades from it count as one teacher). The grading tool is built (section 5). | About 20 conversations × 10 minutes × 2 teachers |
| B6 | **Content review.** All 8 topic packs are published (5 added on 1 Dec 2026 at the owner's instruction). The assistant wrote all 8; no other person has reviewed them. | Questions that are awkward, too hard for the level, or insensitive would reach learners. | A named reviewer, using `content/drafts/README.md`. | An hour per pack |
| B7 | **Someone named to watch it.** There is no alerting. A failed assessment, a model outage or a spend spike would be noticed only by someone looking at the operations pages. | Section 4, items O4, M4, A8. | Owner names a person and a daily routine (section 5). | 10 minutes a day |
| B8 | **Email sign-in for practice accounts (`/practice`).** Needs an email service, which only the owner can set up: a Resend account (or similar), a verified sending address, then `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, `MAIL_FROM` and (optionally) `PRACTICE_SECRET` in Vercel. Migration `029` is applied only to local test databases. Without the email service the page says email sign-in is not available; it never pretends to send. | Practice accounts cannot be used by real people. Nothing else is affected. | Owner creates the account and approves the migration. | 30 minutes |

### Also needs doing, but does not block a small pilot

- Upgrade `next`: `npm audit` reports a **critical** advisory on the framework (cache poisoning of SSG/ISR pages in self-hosted applications), three high and one moderate in other packages. A fix is available. The advisory concerns self-hosted deployments, and the app runs on Vercel, but it should be upgraded in its own PR (it touches the whole app, so it was not done here unasked).
- The Vercel functions run in Singapore (`vercel.json`: `sin1`) while the database examples point to Mumbai (`ap-south-1`). Each query crosses regions. Confirm where the database is and, if it is Mumbai, move the region to `bom1` (the practice coach did this before and it cut turn time).
- Backups have not been shown to restore (D1), and deletion protection on the production project is not evidenced (D2).
- Provider-side spend limits and a low-balance alert (A8, M4).

## 2. What was tested

All against a local database and the offline mock. Nothing was run against the live database.

| Test | Result | What it covers |
|---|---|---|
| `scripts/conversation-tests.ts` | **256 passed** | Topic packs, director, partner, validator and fallback, sessions and turns, access by role, rubric and scoring, evaluator validation and repair, reports, assessment job, voice service with a Sarvam stand-in, cost tagging and cost arithmetic, manager and operations views, content admin, pause switch, erasure, teachers' grades and calibration |
| same, with a one-connection database pool (`PG_POOL_MAX=1`) | **256 passed** | The serverless worst case; no connection-hang patterns in the new code |
| `scripts/roleplay-tests.ts` (practice coach) | **300 passed** | No regression from the shared edits (provider, retention, jobs) |
| `scripts/acceptance.ts` (job portal) | **114 passed**, also with a one-connection pool | No regression, including candidate erasure |
| Playwright browser tests | **15 passed** | Full spoken conversation to a report; typing fallback; privacy between learners; manager and operations views; blind grading by a reviewer who cannot reach the AI's scores; calibration; pause switch; phone-sized layout |
| `scripts/conversation-load.ts` | 100 learners at once × 10 turns: **0 errors**, turn time p50 35 ms, p95 46 ms, all 100 assessed in 0.2 s; also clean with a one-connection pool | Our code and the database under concurrency. **The mock has no model delay, so this says nothing about a live model.** |
| `scripts/conversation-eval.ts` | band matches in 7 of 12 cases; every skill within range in 69 of 72 | The pipeline only. The mock reads word counts; it is not a judge. |
| Independent review of the whole stack | see section 7 | A fresh reader looked for authorization holes, privacy leaks and race conditions |

**Found and fixed during this round (by my own tests):** candidate erasure did not remove practice-coach or conversation transcripts (it removed only the older sales-practice data); a learner who tapped "Allow voice" and "Start" quickly could land in typing mode; on a phone the conversation sat below the notes card.

**Found by the independent review and fixed** (details in section 7): a practice-coach request could permanently fail a conversation's assessment job; a reply claim could be released by the wrong request; a lost reply was never regenerated; teachers could see the AI's scores before grading; a late duplicate run could undo a finished report; spreadsheet formulas in names; unlimited read-aloud calls; and smaller leaks and edge cases.

**Not tested, and why:** a real model (no key), real speech recognition (no real microphone in automated tests), real phones (only an emulated 390 × 844 touch screen), production (not touched), and load with real provider latency.

## 3. Build checklist audit

Must items first within each section. "Fix" is what remains.

### 0. Before writing code
| ID | Status | Evidence | Fix |
|---|---|---|---|
| P1 | ✅ | `docs/conversation/README.md`, kept current at each phase | none |
| P2 | ❌ | No page says who owns the Supabase project, the Vercel project, the AI provider keys, Sarvam, the OTP provider | Write the owners page (section 8, decision D2) |
| P3 | ⚠️ | `CLAUDE.md` covers production migrations, seeds, merges. Nothing yet on switching the live model or on spend | Add to the rollout runbook once the owner has decided |
| P4 | ⚠️ | Numbers are named in section 5 of this document for the pilot (10 learners, up to 5 at once) | Owner confirms |
| P5 | ⚠️ | Transcripts are personal data: kept for the tenant's retention period (default 180 days), deleted by erasure, never in URLs or logs, and phone numbers, ID numbers and emails are removed before text goes to the AI provider. There is no one-page data classification | Write it with the privacy notice (U6) |

### 1. Simplicity
| ID | Status | Evidence | Fix |
|---|---|---|---|
| C1, C2, C3 | ✅ | Small modules, one pattern each; the registry code was copied once (topics, rubrics) and the second copy (grades) was not extracted until needed | none |
| C4 | ⚠️ | No known dead code; `e2e/converse-oversight.spec.ts` repeats a helper now in `e2e/fixtures.ts` | Switch it to the shared helper |
| C5, C6 | ✅ | `src/modules/conversation/`, `src/app/converse/`, `src/app/ops/conversations/`; comments explain why | none |
| C7 | ✅ | No new dependencies were added | none |

### 2. Configurable and generic
| ID | Status | Evidence | Fix |
|---|---|---|---|
| G1 | ✅ | Topics, rubric (anchors, caps, bands, weights) and prompts' wording versions are data or versioned files; new version needs no code | none |
| G2 | ✅ | Tenant-scoped; English only by design | none |
| G3 | ✅ | `.env.example` lists `RP_LLM_MODEL_CONVERSE`, `RP_LLM_MODEL_EVALUATOR`, `SARVAM_*`, `AI_PRICES`, `AI_USD_INR` | Add a line saying `RP_PROVIDER` must be set explicitly in production |
| G4 | ⚠️ | `RP_PROVIDER` unset means **the mock, silently** (`providers/index.ts`). The checklist records this exact mistake. Mitigation added: operations pages now show a warning when the AI is the mock | Make production refuse to start the coach on the mock unless it is chosen on purpose (this also changes the practice coach, so it needs the owner's yes) |
| G5 | ⚠️ | Pause switch is a setting with an audit entry. Model choice is an environment variable, so changing it needs a redeploy | Accept for the pilot |
| G6 | ✅ | Pacing, metrics, scores, percent, band, cost: all in code | none |

### 3. Security
| ID | Status | Evidence | Fix |
|---|---|---|---|
| S1 | ✅ | `.env.local` is git-ignored; no key patterns in the tree; none in git history (`sk-ant-api`, `AIzaSy`, `service_role`, `sk_live`) | none |
| S2 | ✅ | Every service function checks role and tenant on the server; tests prove it (learner, other learner, other team's manager, other tenant, author). The independent review checked every role check, server action and route and found none missing; the issues it found are fixed (section 7) | none |
| S3 | ✅ | Each role has a "must not" test: lists, summary, trace, cost, grades, calibration, pause, content admin, export | none |
| S4 | ✅ | Turn text, ids, profile, topic and rubric JSON, scores, audio size are all validated on the server | none |
| S5 | ✅ | `/api/converse` and every ops route and server action re-checks identity; the CSV routes return 403 | none |
| S6 | ✅ | Per-learner rate limits on start, turn, finish and read-aloud. The tenant's daily provider call budget (the one the practice coach honours) now also applies: when it is used up, replies fall back to the pack's question and assessments wait. It only bites if the tenant has set a budget | Check what the production tenant's budget is set to |
| S7 | ✅ | A manager sees only the names of the teams they manage, and reads a conversation only once it is finished. URLs carry ids only; logs and metrics carry ids, counts and times; evaluator error messages carry no learner words; the learner's payload never carries the pack, prompts or generation internals (tested) | none |
| S8 | ❌ | Sessions rely on the app's identity cookie; sign-in is simulated (blocker B1) | With B1 |
| S9 | ❌ | `npm audit --omit=dev`: 1 critical (`next`), 3 high (`postcss`, `sharp`, `source-map-js`), 1 moderate (`fast-uri`); fixes available | Upgrade in a separate PR |
| S10 | ⚠️ | HTTPS from Vercel; no security headers configured in `next.config.ts` | App-wide task |

### 4. Performance
| ID | Status | Evidence | Fix |
|---|---|---|---|
| F1 | ⚠️ | `vercel.json` says Singapore; README examples say Mumbai | Confirm and align |
| F2 | ❌ | No real timings. `conv_turn_ms` and `conv_evaluation_ms` are recorded; with the mock they are meaningless | Measure in the supervised trial (B3) |
| F3 | ✅ | Indexes on session by learner and date, unique turn keys, one-active-per-topic; lists use bounded queries | none |
| F4 | ✅ | Lists paginate (max 200). The team summary reads up to 5,000 rows into memory, fine for a pilot | Revisit at scale |
| F5 | ✅ | Assessment runs as a background job with a visible "preparing" state | none |
| F6 | ➖ | No images | |
| F7 | ⚠️ | An emulated phone screen passes (no sideways scroll, chat first, microphone 76 px). Buttons are 36 px tall, under the 44 px guideline | Real phones (B3); consider taller buttons |

### 5. Scalability and capacity
| ID | Status | Evidence | Fix |
|---|---|---|---|
| X1 | ⚠️ | Arithmetic below. The AI provider's own limits depend on the plan chosen, which is not chosen yet | Do it with B2 |
| X2 | ✅ | State is in the database; only the model circuit-breaker is per process | none |
| X3 | ✅ | Tested with a pool of one and with 100 simultaneous conversations | none |
| X4 | ⚠️ | Local load test only (mock, local database) | Repeat with the real model before any larger group |
| X5 | ⚠️ | A conversation is roughly 50 KB (30 turns plus the evaluator's stored output); 10,000 conversations is about 500 MB. Retention default 180 days | Confirm the retention period with the privacy notice |

**Capacity arithmetic (an estimate, not a measurement).** A 15-minute conversation has about 25 to 30 answers, so one speech-to-text call and one read-aloud call roughly every 30 to 36 seconds per learner: about 2 of each per minute. Sarvam's pay-as-you-go limit (from the build checklist's own notes) is 60 requests a minute for each, which allows about 30 learners talking at once, and about 20 if you plan with margin. A pilot of 10 learners, with at most 5 at the same time, is far inside that. The model provider's limit has to be checked once it is chosen.

### 6. Negative scenarios
| ID | Status | Evidence | Fix |
|---|---|---|---|
| N1, N2 | ✅ | Empty, too long, bad id, double submit, two at once (409), duplicate message returns the stored reply | none |
| N3 | ✅ | Model: timeout, one retry, then the pack's own question; assessment: retried, then "failed" with operator retry; speech: falls back to typing | none |
| N4 | ✅ | Pending, failed, too-short, not-finished, paused, empty list states are designed | none |
| N5, N6 | ✅ | Resume after closing the tab; 10-minute idle expiry; stale claim recovery | none |
| N7 | ⚠️ | A risks table exists in the README; extended in section 8 | Owner names the people |

### 7. Data safety
| ID | Status | Evidence | Fix |
|---|---|---|---|
| D1 | ❌ | No evidence that a backup has been restored | Try one restore and write down how far back it goes |
| D2 | ❌ | Deletion protection on the production project not evidenced | Check the project settings |
| D3 | ✅ | Numbered migrations 024 to 027, all additive | none |
| D4 | ✅ | `cv:seed` compares a hash and refuses to overwrite a published version with different content | none |
| D5 | ⚠️ | Discarding a draft has no "are you sure" step (it is audited, and published versions can never be discarded) | Add a confirmation |
| D6 | ✅ | Hard delete only through retention and erasure (deliberate, personal data) | none |
| D7 | ✅ | Tests refuse any database that is not local | none |

### 8. Observability
| ID | Status | Evidence | Fix |
|---|---|---|---|
| O1 | ✅ | `logError` with ids; metrics for turns, fallbacks, assessments, failures | none |
| O2 | ✅ | Audit entries for topic and rubric changes, pause and resume, consent, grading, assessment retry, erasure | none |
| O3 | ⚠️ | Events are counted and the operations pages show them, but there is no dashboard over time beyond cost | Enough for a pilot |
| O4 | ❌ | No alerts for error spikes, failed assessments, provider failures or low balance | B7 names a person to look; automate later |
| O5 | ⚠️ | Process in `CLAUDE.md` (wait for READY); the app shows no version | Add a version line to the footer |

### 9. Release and change control
| ID | Status | Evidence | Fix |
|---|---|---|---|
| R1 | ✅ | All suites before every PR | none |
| R2 | ✅ | Files staged by path | none |
| R3 | ✅ | Five small stacked PRs | none |
| R4 | ❌ | No written rollback | Section 6 has one: pause, then leave the tables (additive) |
| R5 | ✅ | The pause switch needs no deploy | none |
| R6 | ⚠️ | Vercel previews exist; whether they use their own data is not evidenced | Check |

### 10. People, product and polish
| ID | Status | Evidence | Fix |
|---|---|---|---|
| U1 | ⚠️ | Labels, roles, live regions, focus outlines, large microphone button; no automated contrast or keyboard audit | Run an audit |
| U2 | ⚠️ | Emulated phone only | B3 |
| U3 | ➖ | English only, by design | |
| U4 | ✅ | Uses the app's own look | none |
| U5 | ✅ | Plain-language errors, no codes to learners | none |
| U6 | ⚠️ | The pre-brief says who reads the transcript, that an AI assesses, and what happens to audio; voice consent is recorded. There is no separate privacy notice or terms page | Write it (with D2, P5) |

### 11. Cost
| ID | Status | Evidence | Fix |
|---|---|---|---|
| M1 | ❌ | No real usage yet | After the trial |
| M2 | ⚠️ | Arithmetic below | Replace with measured numbers |
| M3 | ❌ | Provider free-tier limits unknown (no provider chosen) | With B2 |
| M4 | ❌ | No low-balance alert | Set one in the provider console |

**Cost per conversation, by arithmetic (not measured).** About 28 partner calls with roughly 4,500 input tokens and 60 output tokens each, plus one assessment of about 8,000 input and 2,000 output tokens. At the price list's rates for `claude-sonnet-5-5` (an example, not a recommendation: $2 per million in, $10 per million out) that is about $0.31, or roughly ₹27, with no prompt caching; caching the topic pack would cut it noticeably. Sarvam speech is extra and has no price entered yet. The real figure depends on the model chosen and will be on the cost page after the first supervised conversations.

### 12. Handoff and documentation
| ID | Status | Evidence | Fix |
|---|---|---|---|
| H1 | ✅ | `docs/conversation/README.md`: how to run, env, tests, content | none |
| H2 | ⚠️ | The README and this document serve as the status; nothing is live yet | Keep both current |
| H3 | ➖ | NayiDisha only | |
| H4 | ➖ | Process: hand credentials over through a password manager | |

### 13. AI-specific
| ID | Status | Evidence | Fix |
|---|---|---|---|
| A1 | ⚠️ | Models are settings, per job (partner, assessor), by environment variable | Redeploy to change; acceptable |
| A2 | ❌ | The eval set has never been run on a live model | After B2, run `npm run cv:eval` |
| A3 | ⚠️ | Partner model chosen: `gemini-3.5-flash-lite` (Google: stable, retirement no earlier than 21 Jul 2027). `gemini-2.5-flash` stops working on 1 Dec 2026, so it is not used. The assessor model is undecided | Choose the assessor; note its retirement date; check monthly |
| A4 | ⚠️ | The partner always has the pack's own question to fall back on; the assessment retries and then waits for an operator | Acceptable |
| A5 | ✅ | `converse_v2`, `conv_assess_v3`, `conv_tips_v1` stored with every conversation and assessment | none |
| A6 | ✅ | One usage row per call with conversation, job, prompt, purpose; cost per conversation, week and month | none |
| A7 | ⚠️ | Prices are in code and an environment setting; Gemini 3.5 Flash-Lite is entered ($0.30 / $0.03 cached / $2.50); Sarvam prices are not | Enter the Sarvam prices |
| A8 | ⚠️ | The tenant's daily call budget now limits calls (see S6). There is still no rupee budget, no warning banner and no provider low-balance alert; that guard is undecided | Decision D4 |
| A9 | ⚠️ | The eval runner is small (12 cases) but does not estimate its cost first | Add before growing the set |
| A10, A11 | ✅ | Assessment keeps a trace (raw output, errors, dropped findings), seen by operations only and deleted with the conversation. The partner keeps a record of how each reply was made, not the raw output | none |
| A12 | ⚠️ | 12 synthetic cases, graded by the assistant | Teachers replace and extend them (B5) |
| A13 | ⚠️ | Compare two settings by running the eval twice | Fine for now |
| A14 | ✅ | Evaluator output is validated; two tries, then it fails safely | none |
| A15 | ⚠️ | The partner is told to use only the pack's talking points; nothing checks its claims | Spot-check in the trial |
| A16 | ✅ | Learner text reaches the model only as quoted data (tested against an injection string, with the mock) | Confirm with the real model |
| A17 | ⚠️ | Teachers can now grade blind and compare; there is no way to correct a learner's published score | Add if the pilot shows it is needed |
| A18 | ❌ | Provider data terms not checked | B2 |
| A19 | ✅ | Pause switch (new): stops new conversations and turns at once, keeps work, resumes without loss | none |
| A20 | ✅ | The pre-brief and consent notice say an AI is the partner and an AI writes the report | none |

### The ten-point pre-launch gate
| # | Item | Status |
|---|---|---|
| 1 | P1 spec current | ✅ |
| 2 | S1 no secrets in the repo | ✅ |
| 3 | S2 server-side authorization | ✅ (review in section 7) |
| 4 | G4 missing config fails loudly | ⚠️ (warning on ops pages; not yet a refusal) |
| 5 | N3 timeouts and fallback messages | ✅ |
| 6 | D1 backups tried | ❌ |
| 7 | D4 production scripts check live data first | ✅ |
| 8 | O5 deploy confirmed live | ⚠️ |
| 9 | X1 capacity arithmetic | ⚠️ (done here; provider limits unknown) |
| 10 | A6 and A8: AI cost logged and capped | ⚠️ (logged ✅; capped by call count only) |

## 4. The pilot plan (proposed; the owner decides)

**Who and how long.** About 10 final-year students and job seekers from regional colleges, at most 5 talking at the same time, for 2 weeks. Each does 3 to 4 conversations on different topics. Include a few from engineering, a few BCA, a couple of non-technical degrees.

**Before day 1.** Blockers B1 to B7 closed. A dry run by two team members on laptop and phone. A one-page learner guide (what it is, how to start, that it is saved and readable by the manager and the team, who to call).

**Each day (10 minutes, a named person).**
1. Operations, Conversations: any "assessment failed" or "fallback" counts? Open one and read it.
2. Cost page: today's live cost against the budget.
3. Flagged lines ("not what I said"): are speech errors common for some accents?
4. If anything looks wrong, use the pause switch first and ask questions afterwards.

**Success criteria (proposed numbers).**
| Measure | Target |
|---|---|
| Conversations finished by those who start | at least 80% |
| Reports ready within 2 minutes | at least 95% |
| Partner replies that used the fallback line | under 3% |
| Typical time for the partner to answer (server side, from the cost and metrics pages) | about 3 seconds or less |
| Assessments that fail | under 2% |
| Calibration targets (section 5) | met |
| Learners who say the feedback was useful | at least 4 out of 5 on average |
| Cost per live conversation | within the budget the owner sets (not yet set) |
| Privacy incidents | none |

**Learner feedback.** Three questions after the report: Did the conversation feel natural? Was the feedback useful and fair? What would you change?

## 5. Calibration: how to do it

1. **Pick the graders.** Two or three teachers, each given the reviewer or operator role (operations does this).
2. **Grade blind.** Each teacher opens *Conversations, Calibration*, then a conversation from "Waiting for your grade". The page shows the transcript and the rubric and **hides the AI's result and the learner's name**. They score six skills from 1 to 5.
3. **Aim for 20 conversations, with at least 6 graded by two teachers** (so we learn how much teachers agree with each other). The 12 synthetic cases in `content/eval/conversation/cases.json` can be re-graded by the teachers too.
4. **Read the report** (operations only): band agreement, average error per skill (positive means the AI is more generous), how often the AI is within one point, and how often teachers agree with each other. The page lists each target and says what is missing.
5. **If the targets are not met:** change the rubric (new version: anchors, caps, band cut-offs) or the evaluator prompt (a new id), run the eval set again, and have teachers grade a fresh batch.
6. **The targets** (proposed; in `src/modules/conversation/grading.ts`): at least 20 graded, at least 6 double graded, band agreement at least 70%, within one point on at least 85% for every skill, average error at most 0.3 either way.

Until the targets are met the level shown to learners is a draft. A cautious option for the pilot is to show learners the skill scores and feedback but not the band label.

## 6. Production rollout runbook (each step needs the owner's yes)

1. Confirm blockers B1 to B3 and B5 to B7 are in hand, and that the AI provider, its terms and the models are chosen (B2).
2. Merge the PRs in order: 57, 58, 59, 60, 61 (and the PR that carries this document and the pilot tools, once opened). Do not push or merge the next until the previous one is merged.
3. **Apply migrations `024` to `027` to the production database, in that order**, before the deploy of the code that needs them (they only add tables, columns and a job kind). Note that `npm run db:migrate` applies every pending migration, not only these.
4. Wait until the Vercel production deployment of the merge commit is **READY**. Trigger it by API if the merge did not.
5. Set the environment: `RP_PROVIDER=openai_compatible`, `RP_LLM_BASE_URL`, `RP_LLM_API_KEY`, `RP_LLM_MODEL_CONVERSE`, `RP_LLM_MODEL_EVALUATOR`, `SARVAM_API_KEY` (if used), `AI_PRICES` for Sarvam in rupees. Redeploy.
6. `npm run cv:seed` publishes the rubric and the reviewed topic packs.
7. Open *Operations, Conversations*: the "offline mock" warning must be gone. Run one conversation as a test learner, all the way to a report. Check the cost page shows it.
8. **Rollback:** use the pause switch (instant). The migrations are additive and can stay. To go further, revert the deploy; no data needs undoing.

## 7. Independent review

A second reader, who had not seen my reasoning, read the whole stack looking for authorization holes, privacy leaks, race conditions and production-only failures. It returned 14 findings. I checked each against the code before acting; one was not substantiated, the rest were real and are fixed, each with a test.

| # | Severity | Finding | What was done |
|---|---|---|---|
| 1 | High | A practice-coach request could claim a conversation's assessment job, find no handler in that route's bundle, and fail it for good, leaving the learner on "preparing" forever. | **Fixed.** A process now claims only job kinds it has a handler for (`runnableKinds`). |
| 2 | High | All operations logins share one practice-coach user, so two teachers using it would overwrite each other's grades and teacher agreement could never be measured. | **Mitigated.** The calibration report counts distinct grader accounts and will not call the AI ready on one; the readiness blockers say each teacher needs their own login. Fully fixed only by real sign-in (B1). |
| 3 | Medium | Blind grading was not blind: any operator could see the AI's scores. | **Fixed.** Grading moved to `/converse/grade`, usable by a reviewer-only account that cannot reach the calibration page, the conversation detail or the report API (browser test). Operators and administrators can still see everything by design, so teachers should use the reviewer role. |
| 4 | Medium | Learner words reach logs through the assessment error message. | **Not substantiated.** The errors that are thrown never contain quotes (quotes go only to the stored trace). One echoed model-supplied id is now truncated. |
| 5 | Medium | A slow assessment can be run twice after its lease expires, and the loser could undo a finished report. | **Fixed.** The first run to finish wins; a late "gave up" cannot overwrite a finished report. |
| 6 | Medium | A learner named like a spreadsheet formula could run it when operations open the calibration CSV. | **Fixed.** Text cells that start with `=`, `+`, `-`, `@`, tab or carriage return are defused; numbers keep their sign. |
| 7 | Medium | Read-aloud had no rate limit or pause check, and no AI call honoured the daily provider budget. | **Fixed.** Both added; over budget, replies use the pack's question and assessments wait. |
| 8 | Low-medium | The 60-second reply claim was shorter than a slow model call, so a second message could take it over, collide on the turn number, and have its claim cleared by the first. | **Fixed.** The claim lasts 150 seconds and only its owner can release it. |
| 9 | Low-medium | A learner line saved without its reply stayed without one for good. | **Fixed.** Sending the same message again makes the missing reply, once. |
| 10 | Low-medium | "Retry the assessment" from the operations screen could be cut short on Vercel. | **Fixed in code** (the page now has the long limit); not verifiable here, so check it on the first real retry. |
| 11 | Low | A manager saw the names of teams they do not manage. | **Fixed.** |
| 12 | Low | The manager's summary tiles and list could cover different teams. | **Fixed.** |
| 13 | Low | A quote could match part of a word ("go to scho"). | **Fixed.** Quotes must match whole words. A learner can still try to talk the evaluator into higher scores; only the measurement caps limit that, which is why the calibration check matters. |
| 14 | Low | A manager or operator could read a conversation while it was in progress; the learner's payload carried topic-pack ids. | **Fixed for managers** (finished conversations only) and the ids are removed. Operations can still read a live conversation, for support. |

**What the review found no problem with:** every role check on the services, routes and server actions; tenant scoping; the pause handling; the scoring arithmetic, India-time week and month buckets and calibration maths; SQL parameter handling; and erasure and retention coverage.

## 8. Decisions and tasks for the owner

| # | Decision or task | Recommendation |
|---|---|---|
| D1 | How are pilot learners identified (B1)? | A real OTP or WhatsApp sign-in if it can be ready in time; otherwise operations create the accounts and hand them over, and the pilot says so |
| D2 | Who owns each account (P2)? Supabase, Vercel, the AI provider, Sarvam, the OTP provider. Write it on one page | Start the page with whatever is known; blanks are useful too |
| D3 | Which AI provider and models, and are the provider's data terms acceptable (B2)? | A fast model for the partner and a more careful one for the assessor; avoid anything shutting down soon; check terms first |
| D4 | Budget guard: yes or no, and at what monthly amount? Stop at the limit, or only warn? | Warn at 80% and 100% for the pilot; add a stop later if spend surprises you |
| D5 | Should production refuse to run the coach on the mock AI (G4)? This also changes the practice coach | Yes: the mock must be chosen on purpose, not by a missing setting |
| D6 | Who are the teachers who grade, and who signs off the rubric (B5)? | Two teachers, one of whom signs off |
| D7 | Who reviews the topic packs (B6), and who watches the pilot day to day (B7)? | One person for each, named |
| D8 | Show learners the band label during the pilot, or only skills and feedback? | Skills and feedback only, until calibration targets are met |
| D9 | Pilot cohort, dates and success numbers (section 4) | Confirm or change |
| D10 | Upgrade `next` in its own PR (S9)? | Yes, soon |

### Known risks handled by process (bucket C)
| Risk | Likelihood | Impact | Who acts | What they do | How we notice |
|---|---|---|---|---|---|
| AI provider credit runs out | Medium | Replies fall back to the pack's questions; assessments wait | Named person (D7) | Top up in the provider console; pause if needed | Fallback count on the operations page; low-balance alert (set in the console) |
| A model is retired by its provider | Medium | Calls fail | Owner | Switch the model setting and redeploy; run the eval set first | Provider announcement; failed-call count on the cost page |
| Speech provider limit hit during a session | Low for the pilot | Some learners cannot use the microphone | Owner | Ask for a higher limit before any larger group | Failed speech calls on the cost page; learners fall back to typing |
| A learner asks for their data to be deleted | Low | Legal duty | Operations | Raise the erasure request in the app; it now removes both coaches' data | The request queue |
| A learner shares private details in a conversation | Medium | Personal data in a transcript | Operations | Delete that conversation (retention or erasure); remind learners | A manager or teacher reading transcripts |
| The AI scores unfairly for some accents or speech styles | Medium | Learners misjudged | Teachers and owner | Compare flagged-line rates and calibration by group; fix the rubric or hold the band label back | Calibration page; flagged lines |
| Production database lost or project deleted | Low | All data lost | Account owner | Restore the latest backup (try it once first, D1) | Site down |
