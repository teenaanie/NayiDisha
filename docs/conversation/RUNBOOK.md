# Conversation coach runbook

## First, the pause switch
Operations, Conversations: **Pause conversation practice**. It takes effect at once. Learners see a calm message, work already said is kept, and finished conversations wait to be assessed and finish by themselves after **Resume**. Use it first if the model misbehaves or spend runs away; ask questions afterwards.

## Signals
Metrics are stored in `rp.metric_event` (and logged as `kind: rp_metric` unless `RP_LOG_METRICS=0`). They carry ids, counts and times, never learner words.

| Metric | Meaning |
|---|---|
| `conv_turn_ms` | One learner turn, with `origin` (live or fallback), the director's `move` and `mode` (voice or text) |
| `conv_partner_fallback` | The partner used the pack's own question instead of the model |
| `conv_budget_exhausted` | The tenant's daily call budget was used up for a reply |
| `conv_evaluation_ms`, `conv_report_percent` | Assessment time and the result |
| `conv_evaluation_failed`, `conv_report_insufficient` | An assessment gave up; a conversation was too short to score |
| `conv_stt_ms`, `conv_stt_failed` | Speech recognition |
| `conv_session_started`, `conv_session_finished` | Use |

```sql
SELECT name, count(*), avg(value) FROM rp.metric_event WHERE created_at > now() - interval '1 hour' AND name LIKE 'conv_%' GROUP BY 1;
```
**Look at daily:** the Conversations page (failed assessments, fallback counts), the Cost page (today's spend, "no price" warnings), flagged lines.

## The queue
```sql
SELECT status, count(*) FROM rp.job WHERE kind = 'conv_evaluate' GROUP BY 1;
SELECT id, attempts, max_attempts, last_error FROM rp.job WHERE kind = 'conv_evaluate' AND status IN ('failed','queued');
```
- Assessments run after a learner finishes, and are picked up again whenever the report page is open. A paused coach or an used-up daily budget gives the try back, so waiting conversations do not turn into failures.
- A process claims only job kinds it has a handler for, so a practice-coach request cannot fail a conversation's job.

## Common incidents
| Symptom | Likely cause | Action |
|---|---|---|
| Learner sees "Conversation practice is paused" | The switch is on | Resume it |
| A learner is stuck on "Preparing your report" | Assessment waiting (paused, budget, slow model) or the job never ran | Check the pause switch and the daily budget; open the conversation page in Operations: it shows the attempts |
| "Report is taking longer than usual", state `evaluation_failed` | The assessor's output was invalid twice, or no rubric is published | Operations, open the conversation, read the error, then **Retry the assessment**. Never "fix" it by repointing to another rubric |
| Many replies are the pack's own question | The model is slow or down, or the budget is used up | Check the provider's status and the Cost page; pause if it persists |
| Cost page shows "no price" | A model has no entry in the price list | Add it to `src/modules/ai-usage/prices.ts` or `AI_PRICES` (Sarvam prices in rupees) |
| Operations pages say "the AI here is the offline mock" | `RP_PROVIDER` is not set | Set it in the environment and redeploy |
| Microphone does not work for a learner | Browser speech support (iPhone Safari is weakest), permission, or Sarvam limit | The learner can switch to typing; check `conv_stt_failed` |

## Changing the model or the prompts
- **Model:** set `RP_LLM_MODEL_CONVERSE` (partner) and `RP_LLM_MODEL_ASSESS_CONV` (assessor; if unset it uses `RP_LLM_MODEL_EVALUATOR`, the AI Coach's). Run `npm run cv:eval` first and compare with the last run; check the Calibration page after. Redeploy.
- **Prompts:** never edit `prompt-converse-v2.ts` or `prompt-assess-v1.ts` in place. Add a new file and id, so every stored result still traces to the prompt that made it.
- **Rubric or topics:** a new version through the Topics and rubric page. A published version never changes.

## Data
- **Retention:** `npm run rp:purge` deletes sessions older than the tenant's retention period (default 180 days), conversations included, with everything derived from them. Schedule it daily.
- **Erasure:** a candidate's erasure request in the app now also removes their practice-coach and conversation data and anonymises their account.
- **After any database restore, run `npm run rp:purge` before serving traffic**, so expired or erased transcripts that came back from the backup are removed again. A restore has not been rehearsed yet.
