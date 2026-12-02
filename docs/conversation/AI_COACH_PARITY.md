# Conversation coach against the AI Coach's best practices

Checked on 1 Dec 2026 by reading the AI Coach's own documents (`docs/roleplay/*`, the build checklist's "Learned" notes, `STANDALONE_JOURNEY.md`) and comparing each practice with this module's code. ✅ same practice here · ⚠️ partly · ❌ not here (gap) · ➖ does not apply, with the reason.

## Engineering practices
| AI Coach practice | Here | Evidence or note |
|---|---|---|
| One provider-neutral model interface, with an offline mock that drives every test | ✅ | The conversation coach uses the same `ModelProvider`, adds the tasks `converse` and `assess_conv`, and has mock versions of both |
| Retry with backoff, and a circuit breaker that pauses a failing provider | ✅ | Shared `completeWithRetry` |
| Model output checked by code, with a safe fallback when it fails | ✅ | Partner reply validator (one question, English only, length, no leaks), one retry, then the pack's own question |
| Structured output requested from the provider, and still validated on the server | ✅ | Added on 1 Dec: both calls send a JSON schema |
| Prompts versioned and traced to every result | ✅ | `converse_v2@digest`, `conv_assess_v3@digest` and `conv_tips_v1@digest` are stored with each conversation and assessment |
| Learner text reaches the model only as quoted data (prompt injection) | ✅ | Tested against an injection string |
| Private details removed before text goes to a provider (the AI Coach's own production must-do) | ✅ | Added on 1 Dec: phone and ID numbers and emails become `[number]` and `[email]` in what the model sees; stored text is unchanged. It cannot find names, so the pre-brief still tells learners not to share them |
| Prompt caching (it cut AI Coach turn time) | ✅ in code, ⚠️ unmeasured | Added on 1 Dec: prompt `converse_v2` puts the instructions, persona and whole topic pack first and the changing parts last, so a provider can cache the long beginning. Check the "cached" token column on the cost page after the first real conversation |
| Speak the first sentence early (cut AI Coach turn time from about 17 s toward 8 to 10 s) | ❌ | Replies are not streamed: Maya's whole reply (one to three short sentences) is made, then spoken. Short replies keep this small, but measure it. Streaming is the next speed-up |
| Host in the same region as the database | ⚠️ | `vercel.json` says Singapore; the README shows a Mumbai database. Confirm and align (the AI Coach moved to Mumbai for this) |
| Durable job queue with leases, backoff and "gave up" handlers | ✅ | Shared `rp.job`; assessment is a job; paused or over-budget jobs wait without failing |
| One open reply at a time, and idempotent messages (the AI Coach's "call-loop flood" fix) | ✅ | Reply claim with an owner stamp; same `client_message_id` returns the stored reply or makes the missing one |
| Per-learner rate limits, a tenant daily call budget and a provider-failure budget | ✅ | Rate limits on start, turn, finish and read-aloud; the daily budget applies to partner and assessment calls |
| Tenant isolation: ids from another tenant are a 404; composite foreign keys; immutable published content and committed turns | ✅ | Tested by role and tenant; database triggers |
| Content as versioned data: draft, review, publish, with author and reviewer different people, all audited | ✅ | Topics and rubric |
| Admin actions that destroy are confirmed, audited and (for published content) impossible (the "Back to list price" lesson) | ✅ | Discard now asks first; published versions can never be discarded |
| Seeds never overwrite what an admin published (the "workbooks over admin uploads" lesson) | ✅ | `cv:seed` compares a hash and refuses a different body under the same version |
| Usage meter with cost by model and feature, test spend labelled | ✅ | Extended with conversation, job, prompt and purpose; weekly and monthly cost page |
| Metrics and logs carry ids and counts, never learner words | ✅ | Checked in the independent review |
| Retention purge, and erasure on request | ✅ | The erasure flow now also covers the AI Coach's own data (it did not before) |
| After a restore, run the purge before serving traffic | ⚠️ | Documented in the new `RUNBOOK.md`; a restore has never been rehearsed (same as the AI Coach) |
| A runbook: signals, queue queries, common incidents | ✅ | `docs/conversation/RUNBOOK.md`, added on 1 Dec |
| Browser tests, local-only test guards, one-connection-pool run | ✅ | 15 browser tests, 264 conversation checks, both pool sizes |
| Fail loudly when the AI is not configured (the "silent mock" lesson) | ⚠️ | Same weakness as the AI Coach: no `RP_PROVIDER` means the mock. Operations pages now warn. Making production refuse is decision D5 |

## Product features
| AI Coach feature | Here | Note |
|---|---|---|
| Voice with consent, and the heard text kept with how it was heard | ✅ | By decision the learner cannot edit what was heard, so there is no separate "as heard" copy; the recogniser is stored with each turn |
| Evidence-linked feedback: every quote is the learner's own words, checked by code | ✅ | Whole-word matching since the review |
| Scores worked out in code from rules; the model only proposes | ✅ | Caps from the speaking measurements, integer arithmetic |
| Reports with no turn numbers, and calm states when something fails | ✅ | Pending, failed (operator retry), too short, paused |
| Manager analytics, grouped by version | ⚠️ | Team summary exists; it now flags when results from different rubric versions are mixed. No small-group hiding, by the owner's decision |
| A review queue where a person can override an uncertain or risky score, original kept | ❌ | Not built. Teachers' blind grades feed calibration but do not change a learner's published score. Add if the pilot shows scores need correcting |
| Preview a draft in a test session before publishing (not counted in analytics) | ❌ | Topics and the rubric are checked by the validator and eval set, but an author cannot try a draft topic as a learner before publishing it |
| Semantic diff between versions in the builder | ❌ | Admin shows versions and JSON, no diff |
| The AI training agent: a daily review of sessions that suggests prompt and rubric improvements | ❌ | Not built. Worth adding once there is pilot data to review |
| Simulated candidates, for calibration runs and demos | ➖ | Replaced by the 12-case evaluation set and teachers' grading |
| Published JSON Schemas and an OpenAPI file for the API | ❌ | Validators exist in code; no published contracts. Low priority |
| Graded assessment mode with retake grants; focused retries | ➖ | Different product: this coach gives practice and feedback, not a graded test. "Your goal for next time" stands in for a retry plan |
| Hindi and Marathi | ➖ | English only, by the owner's decision |
| Hidden facts and disclosure rules | ➖ | A conversation partner has no facts to guard |

## What this adds beyond the AI Coach
Blind teacher grading and a calibration report with targets; a pause switch; a cost page by week and month with per-conversation cost; a load test; operations screens for the transcript, trace and cost of one conversation.

## The gaps worth closing, in order
1. **Streaming and speaking the first sentence early** (speed), once real timings show it matters.
2. **Preview a draft topic as a learner** before publishing it, before the topic list grows.
3. **A person can correct a score** (a review queue), if teachers disagree with the AI in the pilot.
4. **The training agent**, once there are real conversations to learn from.
