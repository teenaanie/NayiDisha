/**
 * A small load test for the conversation coach: N learners hold a conversation at the same time.
 *
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_t RP_PROVIDER=mock npx tsx scripts/conversation-load.ts [learners=20] [turns=8]
 *
 * Local database only. With the offline mock there is no model delay, so this measures OUR code and the database
 * (turn handling, locking, the job queue, the pool), not a live model or speech service. Add the live model's
 * latency to the turn times it prints to estimate a real session. Test learners are removed afterwards.
 */
import { sql } from '../src/lib/db';
import { actorFor } from '../src/modules/roleplay/service/context';
import { drain } from '../src/modules/roleplay/service/jobs';
import { eraseLearner } from '../src/modules/roleplay/service/retention';
import { finishSession, startSession, submitTurn } from '../src/modules/conversation';

const ANSWERS = [
  'I am studying computer applications in Pune because I like building small programs and solving problems for people',
  'My favourite subject is databases because it was practical, for example we built a small library system with a team',
  'For my final year project I made a simple attendance app for my college, and I also tested it with fifty students',
  'I was responsible for the database design and testing, so I learned how important it is to plan before writing code',
];
const TOPICS = ['CV_INTRO', 'CV_STUDY', 'CV_CHALLENGE'];
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0; };

async function main() {
  process.env.RP_LOG_METRICS ??= '0'; process.env.AI_METER ??= '0';
  const host = new URL(process.env.DATABASE_URL ?? 'postgres://127.0.0.1').hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`The load test writes data; refusing to run against ${host}. Use a local database.`);
  if ((process.env.RP_PROVIDER ?? 'mock') !== 'mock') throw new Error('Run the load test with RP_PROVIDER=mock: a live model would cost money and the numbers would be the provider\'s.');
  const N = Math.min(Math.max(Number(process.argv[2]) || 20, 1), 200), TURNS = Math.min(Math.max(Number(process.argv[3]) || 8, 1), 20);
  const [t] = await sql<{ id: string }[]>`SELECT id FROM rp.tenant WHERE slug = 'nayidisha'`;
  const [{ n: topics }] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM rp.conv_topic_version WHERE tenant_id = ${t.id} AND status = 'published'`;
  if (!t || topics < 3) throw new Error('Seed first: npm run -s rp:seed && npm run -s cv:seed');
  const subjects = Array.from({ length: N }, (_, i) => `load:learner:${Date.now()}-${i}`);
  for (const [i, subject] of subjects.entries()) {
    const [u] = await sql<{ id: string }[]>`INSERT INTO rp.app_user (tenant_id, subject, display_name, synthetic) VALUES (${t.id}, ${subject}, ${`Load test learner ${i}`}, TRUE) RETURNING id`;
    await sql`INSERT INTO rp.membership (tenant_id, user_id, role) VALUES (${t.id}, ${u.id}, 'learner')`;
  }
  await sql`DELETE FROM rp.usage_counter WHERE bucket LIKE 'turn:%' OR bucket LIKE 'start:%' OR bucket LIKE 'finish:%' OR bucket LIKE 'provider_calls:%'`;   // the day's call budget counts every model call, so a big run would use it up
  const [budget] = await sql<{ b: string | null }[]>`SELECT settings->>'daily_provider_call_budget' AS b FROM rp.tenant WHERE id = ${t.id}`;
  if (budget?.b && Number(budget.b) < N * (TURNS + 1)) console.log(`Note: the tenant's daily call budget is ${budget.b}, below ${N * (TURNS + 1)} calls: some replies will use the fallback line.`);
  const turnMs: number[] = [], errors: string[] = [];
  const started = Date.now();
  await Promise.all(subjects.map(async (subject, i) => {
    const actor = (await actorFor(t.id, subject))!;
    try {
      const { session } = await startSession(actor, { topic_id: TOPICS[i % TOPICS.length] });
      for (let k = 0; k < TURNS; k++) {
        const t0 = Date.now();
        try { await submitTurn(actor, session.session_id, { client_message_id: `load-${i}-${k}-${Date.now()}`, text: ANSWERS[(i + k) % ANSWERS.length], input_mode: 'text' }); turnMs.push(Date.now() - t0); }
        catch (e) { errors.push(`turn: ${(e as { code?: string }).code ?? (e as Error).message}`); }
      }
      await finishSession(actor, session.session_id);
    } catch (e) { errors.push(`learner: ${(e as { code?: string }).code ?? (e as Error).message}`); }
  }));
  const conversationsMs = Date.now() - started;
  const d0 = Date.now(); let drained = 0, n = 0;
  do { n = await drain({ kinds: ['conv_evaluate'], budgetMs: 120_000, maxJobs: 200 }); drained += n; } while (n > 0);
  const evalMs = Date.now() - d0;
  const [{ reported }] = await sql<{ reported: number }[]>`SELECT count(*)::int AS reported FROM rp.conv_session s JOIN rp.app_user u ON u.id = s.learner_id WHERE u.subject = ANY(${subjects}) AND s.state = 'reported'`;
  await sql`DELETE FROM rp.usage_counter WHERE bucket LIKE 'provider_calls:%'`;
  for (const subject of subjects) await sql.begin((tx) => eraseLearner(tx as never, subject));
  await sql`DELETE FROM rp.membership WHERE user_id IN (SELECT id FROM rp.app_user WHERE subject = ANY(${subjects}))`;
  await sql`DELETE FROM rp.app_user WHERE subject = ANY(${subjects})`;
  await sql.end();

  console.log(`\nConversation coach load test (offline mock): ${N} learners at once, ${TURNS} turns each\n`);
  console.log(`  turns handled        ${turnMs.length} of ${N * TURNS}`);
  console.log(`  turn time (ms)       p50 ${pct(turnMs, 50)}   p95 ${pct(turnMs, 95)}   max ${Math.max(0, ...turnMs)}`);
  console.log(`  all conversations    ${(conversationsMs / 1000).toFixed(1)} s from first start to last finish`);
  console.log(`  assessments          ${drained} run, ${reported} of ${N} reported, ${(evalMs / 1000).toFixed(1)} s to drain the queue`);
  console.log(`  errors               ${errors.length}${errors.length ? '  ' + [...new Set(errors)].join(' | ') : ''}\n`);
  process.exit(errors.length || reported !== N ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
