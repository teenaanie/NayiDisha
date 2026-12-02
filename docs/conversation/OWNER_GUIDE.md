# Owner guide: test it once, then go live

## Part 1. Test it once on your Mac (about 20 minutes)

A fresh, fully loaded demo database called `frontline_demo` was prepared on this machine (the first 3 topics and the rubric are in it). It is separate from the live database, which is not touched.

1. **Open Terminal in this folder** (the branch `claude/conversation-pilot-readiness` is checked out here):
   `/Users/teenaanie/Documents/Claude/Projects/JobPortal/NayiDisha/.claude/worktrees/conversation-coach-design-cdfecd`
2. **Make sure the local Postgres is running** (the one on port 5544 that the tests use). If you restarted the Mac and it is off, start it, or tell me and I will.
3. **First look, with no AI cost** (the partner is the scripted offline mock, which is fine for seeing the screens, microphone permission and the report):
   ```bash
   DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_demo SARVAM_API_KEY= RP_PROVIDER=mock npm run dev
   ```
4. **Open Chrome** (not Safari: it has the best speech support) at `http://localhost:3000/demo`, sign in as the **demo administrator** (password `demo-admin`), then go to `http://localhost:3000/converse`.
5. **Real test with Gemini 3.5 Flash-Lite.** Stop the server (Control-C). In the same Terminal put your Gemini key in the session (do not paste it into chat or into a file):
   ```bash
   export GEMINI_API_KEY='paste-your-key-here'
   ```
   Then start again:
   ```bash
   DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_demo SARVAM_API_KEY= RP_PROVIDER=openai_compatible RP_LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai RP_LLM_API_KEY_FROM=GEMINI_API_KEY RP_LLM_MODEL_CONVERSE=gemini-3.5-flash-lite RP_LLM_MODEL_ASSESS_CONV=gemini-3.5-flash-lite RP_LLM_REASONING_EFFORT_CONVERSE=minimal RP_LLM_REASONING_EFFORT_ASSESS_CONV=low npm run dev
   ```
   Operations, Conversations should now **not** show the "offline mock" warning.
6. **Have one real conversation**: choose "Tell me about yourself", tick Allow voice, allow the microphone in Chrome, do the microphone test, press Start talking, and answer at least five times, in your own voice. Then press Finish.
7. **What to look at, and tell me about:**
   - Did Maya's reply come quickly (about 3 seconds or less) and sound natural? Were her questions sensible for the level?
   - Was what was heard accurate for your accent? Mark one line "that is not what I said" to see what it does.
   - Is the report fair and specific? Are the quotes really yours? Does the level (for example "Intermediate (B1)") feel right for how you spoke?
   - Operations, Conversations: open your conversation. See the transcript, how each reply was made, the assessment attempt and the **cost**. The **Cost** tab should now show real rupees. The cached-token share tells us whether prompt caching works.
   - Try the **Pause** button, then talk again (you should see the calm message), then Resume.
   - Open Calibration, then Grade, to try the teacher view (the admin account sees the AI's scores; a real teacher uses the reviewer role only).
8. **Stop the server** with Control-C when you are done. To start over with a clean database, tell me and I will rebuild `frontline_demo`.

If something fails, copy the message you see, or note the step, and send it to me. The terminal output of the server is the most useful thing to include.

## Part 2. What you need to do to go live, point by point

Nothing here can be done for you without your accounts, approval or people. In priority order:

1. **Decide how pilot learners sign in** (blocker B1). The one-time-password provider is a simulator. Options: connect a real SMS or WhatsApp provider (needs an account, and DLT registration for SMS in India), or have operations create accounts and hand them over, and say so openly in the pilot.
2. **Give the production Vercel project the Gemini settings** (blocker B2). In Vercel, Settings, Environment Variables (production): `RP_PROVIDER=openai_compatible`, `RP_LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`, `RP_LLM_API_KEY_FROM=GEMINI_API_KEY` (the key variable the AI Coach already uses), `RP_LLM_MODEL_CONVERSE=gemini-3.5-flash-lite`, `RP_LLM_REASONING_EFFORT_CONVERSE=minimal`, `RP_LLM_REASONING_EFFORT_ASSESS_CONV=low`. If the AI Coach's own settings already use other models, leave them alone: the conversation coach has its own settings.
3. **Decide the assessor model.** If you leave `RP_LLM_MODEL_ASSESS_CONV` unset it uses the AI Coach's `RP_LLM_MODEL_EVALUATOR`. The AI Coach found Flash-Lite too lenient for scoring (a 65 became a 91), so I would not use Flash-Lite for the assessor until the Calibration page shows it agrees with teachers. Run `npm run cv:eval` with each candidate model first and compare.
4. **Check Google's terms for the plan your key is on** (blocker B2): whether your data is used to train models, where it is processed, how long it is kept. The free tier and the paid tier differ. This is yours to read and accept.
5. **Do the real-device test** (blocker B3): one Android phone (Chrome), one iPhone (Safari), one laptop (Chrome), each with the real microphone. Use the same steps as Part 1.
6. **Name two or three teachers** (blocker B5), each with their **own login and the reviewer role**. They grade about 20 conversations; at least 6 should be graded by two teachers. Until the Calibration page says the targets are met, show learners their skill scores and feedback but not the level label.
7. **Name one reviewer for the topic packs** (blocker B6): all 8 are in `content/topics/` and published on release. Nothing there is published until a person has read it.
8. **Name one person to watch the pilot daily** (blocker B7): ten minutes, using `docs/conversation/RUNBOOK.md`. Set a low-balance alert on the Google billing account.
9. **Approve the rollout, step by step** (blocker B4). When you say go, I will: merge the PRs in order (57, 58, 59, 60, 61 and the new one), apply migrations 024 to 027 to the production database, wait for the deploy to be READY, run the seed, and test one conversation. I will not do any of it without your word for each step.
10. **Answer the open decisions** (D1 to D10 in `PILOT_READINESS.md`): in particular the budget guard, whether production should refuse to run on the mock AI, and the pilot cohort and dates.
11. **Smaller things:** upgrade `next` (a critical advisory, in its own PR); confirm which region the database is in and align Vercel; try one backup restore; write down who owns each account (Supabase, Vercel, Google, Sarvam, the OTP provider).


## Part 3. Practice accounts (email sign-in at `/practice`)

To let people sign in with an email code, you need to do three things (nothing here has been done in production):
1. Create an account with an email service. Resend is what the code supports. Verify a sending address (for example `practice@your-domain`), which usually means adding two records at your domain provider. Create an API key.
2. In Vercel, add `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, `MAIL_FROM`, and a long random `PRACTICE_SECRET`.
3. Approve migration `029` (it only adds three tables) to run against production, after the code is deployed.

Then, as operations, open **Conversations → Practice accounts** to set the default number of conversations (3), the daily cap on new sign-ups (200), and to add conversations for a person, switch someone off, or erase them. To test on your Mac: run the app with `MAIL_PROVIDER=outbox`, ask for a code at `/practice`, and read it from the `rp.mail_outbox` table (the email is not sent anywhere).

## Part 4. Staff sign-in on the main page, sentence tips

**Staff sign-in.** The main page (`/`) shows only a sign-in and a "Conversation AI: click here" button (to `/practice`). Staff enter their email and get a 6-digit code. Only addresses on the list can get in; anyone else sees the same "code on its way" message and no email is sent. The list is kept at **Operations, Staff access** (`/ops/staff`). Only a super admin can add, switch off or remove people, nobody can switch off or remove themselves, and the last super admin cannot be removed. Everyone listed has full administrator access, as the demo password gave. The first super admin is added by migration 030 (`teena.anie9@gmail.com`).
It needs email to work in production: `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, `MAIL_FROM` and `PRACTICE_SECRET` (the same settings as practice accounts). The old demo password page `/demo` is no longer linked; remove it only after one real code sign-in has worked in production, or an email problem would lock you out.

**Sentence tips.** A short time after a report is ready, each answer that has a real problem shows "You said / Try" under it in the conversation history (learner, manager and operations see the same). Tips are made by a separate step, so the report is never held up; if they cannot be made the report is unchanged and Operations can press "Make the sentence tips" on the conversation. Every tip is checked in code: it quotes the learner's exact words, keeps their meaning and length, and is never a statement turned into a question.
