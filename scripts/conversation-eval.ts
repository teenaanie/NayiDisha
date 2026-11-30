/**
 * Evaluation set runner (checklist A12, A13). Runs every case in
 * content/eval/conversation/cases.json through the real evaluator and scoring
 * code, and compares the result with the expected band and dimension ranges.
 *
 *   npx tsx scripts/conversation-eval.ts            offline mock evaluator (checks the pipeline)
 *   RP_PROVIDER=openai_compatible RP_LLM_... npx tsx scripts/conversation-eval.ts   a real model (costs money)
 *
 * Run it, and compare with the previous run, before changing the model, the
 * prompt or the rubric. Dimension error > 0 means the model scored higher than
 * the graders; a positive mean error is leniency.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate, type EvalTurn } from '../src/modules/conversation/evaluator';
import { computeMetrics } from '../src/modules/conversation/metrics';
import { scoreSession } from '../src/modules/conversation/rubric';
import { loadPacks, loadRubrics } from '../src/modules/conversation/seed';

interface Case { id: string; level: string; topic_id: string; expected_band: string; expected_dimensions: Record<string, [number, number]>; learner_answers: string[] }

async function main() {
  process.env.AI_METER ??= '0';
  const rubric = loadRubrics()[0];
  const packs = loadPacks();
  const cases = (JSON.parse(readFileSync(join(process.cwd(), 'content/eval/conversation/cases.json'), 'utf8')).cases) as Case[];
  const live = (process.env.RP_PROVIDER ?? 'mock') !== 'mock';
  console.log(`\nEvaluation set: ${cases.length} cases, provider ${live ? process.env.RP_PROVIDER : 'mock (offline)'}${live ? ', model ' + (process.env.RP_LLM_MODEL_EVALUATOR ?? process.env.RP_LLM_MODEL) : ''}\n`);
  let bandHits = 0, dimHits = 0, dimTotal = 0, failures = 0, signed = 0;
  for (const c of cases) {
    // CV_TECH, CV_JOB, CV_TEAM and CV_LEARN have no seed pack yet; any pack gives the vocabulary list the metrics need.
    const bundle = packs.find((p) => p.topic.id === c.topic_id) ?? packs[0];
    const turns: EvalTurn[] = [];
    c.learner_answers.forEach((a, i) => {
      turns.push({ ref: `T${i * 2 + 1}`, speaker: 'learner', text: a, disputed: false });
      turns.push({ ref: `T${i * 2 + 2}`, speaker: 'partner', text: 'That is interesting. Can you tell me more about that?', disputed: false });
    });
    // A real conversation moves through the topic: give each partner turn the sub-topic it would have been on.
    const metrics = computeMetrics(turns.map((t, i) => ({ speaker: t.speaker, text: t.text, generation: t.speaker === 'partner' ? { subtopic_id: bundle.subtopics[Math.floor(i / 4) % bundle.subtopics.length].id } : null })), bundle);
    try {
      const res = await evaluate({ rubric, bundle, turns, metrics, correlation: { tenant_id: 'eval', session_id: c.id }, purpose: 'eval' });
      const score = scoreSession(rubric, Object.fromEntries(res.candidate.dimensions.map((d) => [d.id, d.score])), metrics);
      const bandOk = score.band.label.startsWith(c.expected_band);
      if (bandOk) bandHits++;
      const rows = score.dimensions.map((d) => {
        const [lo, hi] = c.expected_dimensions[d.id];
        const hit = d.score >= lo && d.score <= hi;
        dimTotal++; if (hit) dimHits++;
        signed += d.score - (lo + hi) / 2;
        return `${d.id.slice(0, 4)}=${d.score}${hit ? '' : '!'}`;
      });
      console.log(`${bandOk ? '✓' : '✗'} ${c.id.padEnd(6)} ${String(score.percent).padStart(3)}%  ${score.band.label.padEnd(26)} want ${c.expected_band.padEnd(20)} ${rows.join(' ')}`);
    } catch (e) {
      failures++;
      console.log(`✗ ${c.id.padEnd(6)} evaluator output rejected: ${(e as Error).message.slice(0, 100)}`);
    }
  }
  console.log(`\nBand agreement: ${bandHits}/${cases.length}   Dimensions inside the expected range: ${dimHits}/${dimTotal}   Rejected outputs: ${failures}`);
  console.log(`Mean error against the middle of the expected range: ${(signed / Math.max(1, dimTotal)).toFixed(2)} (positive = more lenient than the graders)\n`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
