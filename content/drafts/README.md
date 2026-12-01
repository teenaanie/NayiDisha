# Draft content: not published, not seeded

Everything here is a **draft written by the AI assistant** and has not been reviewed by a person. `npm run cv:seed`
only reads `content/topics/` and `content/rubrics/`, so nothing in this folder can reach learners by accident.

## Topic packs: `topics/<ID>/pack.json`
CV_TEAM, CV_LEARN, CV_TECH, CV_HOME and CV_JOB, from the outline the owner approved (30 Nov 2026). Each already
passes the pack validator (checked by `npm run test:conversation`). That only means the file is well formed.

**Before any of them is published, a person who knows the learners reads it and checks:**
1. The questions are natural spoken English at the stated level (A2 to C1) and fit regional-college learners.
2. Nothing in it could embarrass or exclude a learner (region, caste, religion, gender, income, college).
3. Every "talking point" is something the partner may say as a fact, and is true. CV_TECH deliberately holds no figures.
4. The guardrails are strict enough for the topic (CV_JOB: no salary figures; CV_HOME: festivals but no religion debates).
5. The vocabulary examples are correct English and useful in an interview.

**To publish one:** move its folder to `content/topics/`, adjust it if the reviewer asks, then follow the release steps in
`docs/conversation/README.md` (the seed publishes it through the draft, review, publish path). Never edit a published
version: change the text, raise `topic.version`, and seed again.
