# Hindi Tutor (`/hinditutor`)

A spoken Hindi tutor for a child (first learner: a Class 6 girl, a complete beginner). A parent signs in with an emailed code and adds a child profile. Each day is a short lesson (get ready with the phrases, then a five-minute conversation with the coach "Didi") and a descriptive report with a parent view. Written from `Hindi Tutor/Hindi Tutor.docx`.

## How a day runs
1. **Get ready** (`/hinditutor/learn/<child>`): the day's phrases in Devanagari, Roman Hindi and English, each with a Listen button (audio is made once and kept, never a learner's voice). No clock runs.
2. **Conversation** (`/hinditutor/s/<id>`): five steps (greet, practise the phrase, reuse it, ask a question, goodbye) with the document's time windows (0:45, 2:00, 3:30, 4:30, 5:00). Hands-free voice (the coach speaks, the microphone opens, a pause of 2.5 s sends the answer), or typing, or tapping a choice. Hard stop at 7 minutes.
3. **Report** (`/hinditutor/s/<id>/report`): Today I can, Two things I did well, My next small step, Try it again, My progress, a collapsed "For my parent", and her conversation with a note under each of her lines.

## The support ladder (in code, `src/modules/hinditutor/director.ts`)
ask, repeat, two choices, sentence starter, model the answer. A short but relevant answer ("मुझे चॉकलेट पसंद") is accepted and the coach models the whole sentence with her own word in it. Asking for help ("फिर से बोलिए") repeats the line and counts as a strength. If she cannot answer even after the model, the coach moves on kindly; nothing is marked wrong. **The progress labels (On her own, With a hint, With a model, Not observed today) come from which rung she answered on, measured in code**, not from a model's opinion.

## Where the Hindi comes from
Every teaching line is written in the pack (`content/hindi/day-N/pack.json`), so a Hindi speaker checks it once. The model only adds a short friendly acknowledgement (checked: Devanagari, at most 14 words, no question, no grammar words; otherwise the pack's own acknowledgements are used) and may polish a few sentences of English in the report (checked: same number of items, no scores or turn numbers). The Hindi in the sentence notes is the pack's own model sentence with her word filled in. If the model is down, a session and its report still work.

## Operator control and adding days
- `/ops/hinditutor`: the list of parents who can sign in (only listed addresses are mailed a code; everyone gets the same answer), the lessons (draft, submit for review, publish; a published lesson is never edited, a change is a new version), and every conversation.
- **The course is the latest published lesson of each day, in day order.** Adding week two is only publishing lessons for days 8 to 14 (paste the JSON on the page, or add `content/hindi/day-8/pack.json` and run `npm run ht:seed`). No code change and no deploy. A child moves to the next day when a day is completed; her parent can choose another day.
- The lesson format is validated (`src/modules/hinditutor/pack.ts`): Devanagari required, a model sentence and a starter for every teaching step, the goodbye last. Have a Hindi speaker review before publishing; open points for the first review are listed below.

## Open points for the Hindi reviewer
- Day 2 phrase "आप कैसे हैं?" (as in the document) versus "आप कैसी हैं?" (matches a woman coach); answers accept both.
- The coach says "मैं दीदी हूँ" and uses feminine forms for herself; check the acknowledgements and goodbye lines.
- Day 6: the document asks to revisit names, feelings, likes and school; the pack revisits the name only (five steps fit five minutes).

## Settings
- `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, `MAIL_FROM`, `PRACTICE_SECRET`: the sign-in email (same as practice accounts).
- `SARVAM_API_KEY`: Hindi speech to text (`saaras`, "codemix" mode) and text to speech (`bulbul`, voice `ishita`, pace `HINDI_TTS_PACE`, default 0.85). Without it the browser's own Hindi voice and recogniser are used.
- `RP_LLM_MODEL_HINDI_COACH`, `RP_LLM_MODEL_HINDI_REPORT`: the models (fall back to the conversation coach's). Cost features `hindi.coach`, `hindi.report`, `hindi.stt`, `hindi.tts` appear in the AI usage meter.

## Privacy
Audio is never stored. The child's words are stored as text with the report; the parent and operations can read them. A parent can remove a profile, which removes everything she said. Parents are on a private list; there is no public sign-up.

## Tests
`DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_t RP_PROVIDER=mock RP_LOG_METRICS=0 npx tsx scripts/hinditutor-tests.ts` (unit and integration; `-- --unit` for unit only) and `e2e/hinditutor.spec.ts`.
