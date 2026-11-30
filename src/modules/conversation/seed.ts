import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from '@/lib/db';
import { canonicalJson, sha256 } from '../roleplay/config/compile';
import { actorFor, type Actor } from '../roleplay/service/context';
import { validateTopicBundle } from './contracts';
import { createRubricDraft, publishRubric, submitRubric } from './assess';
import { createTopicDraft, publishTopic, submitTopic } from './service';
import { validateRubric } from './rubric';

/**
 * Publishes content/topics/<ID>/pack.json and content/rubrics/<ID>/rubric.json into the demo tenant through the same
 * draft → review → publish path the admin screens will use. Idempotent: a
 * version already published with the same content is skipped; the same version
 * with different content is refused (published versions are immutable, so the
 * pack must get a new version number).
 *
 * Run only after the roleplay seed (it creates the author and reviewer accounts)
 * and, in production, only after the deploy of the merge commit is READY.
 */
export const TOPICS_DIR = join(process.cwd(), 'content', 'topics');
export const RUBRICS_DIR = join(process.cwd(), 'content', 'rubrics');
const seat = async (tenantId: string, subject: string): Promise<Actor> => {
  const a = await actorFor(tenantId, subject);
  if (!a) throw new Error(`Seed account ${subject} is missing; run the roleplay seed first.`);
  return a;
};

export function loadPacks() {
  if (!existsSync(TOPICS_DIR)) return [];
  return readdirSync(TOPICS_DIR).sort().map((id) => {
    const raw = JSON.parse(readFileSync(join(TOPICS_DIR, id, 'pack.json'), 'utf8'));
    const v = validateTopicBundle(raw);
    if (!v.ok) throw new Error(`${id}/pack.json does not validate: ${v.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
    return v.bundle;
  });
}

export function loadRubrics() {
  if (!existsSync(RUBRICS_DIR)) return [];
  return readdirSync(RUBRICS_DIR).sort().map((id) => {
    const v = validateRubric(JSON.parse(readFileSync(join(RUBRICS_DIR, id, 'rubric.json'), 'utf8')));
    if (!v.ok) throw new Error(`${id}/rubric.json does not validate: ${v.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
    return v.rubric;
  });
}

export async function seedConversation(log: (s: string) => void = console.log) {
  const [tenant] = await sql<{ id: string }[]>`SELECT id FROM rp.tenant WHERE slug = 'nayidisha'`;
  if (!tenant) throw new Error('Tenant nayidisha is missing; run the roleplay seed first.');
  const author = await seat(tenant.id, 'synthetic:author.meera');
  const reviewer = await seat(tenant.id, 'synthetic:reviewer.rahul');
  for (const b of loadPacks()) {
    const hash = sha256(canonicalJson(b));
    const [exists] = await sql<{ bundle_hash: string; status: string }[]>`SELECT bundle_hash, status FROM rp.conv_topic_version WHERE tenant_id = ${tenant.id} AND topic_id = ${b.topic.id} AND version = ${b.topic.version}`;
    if (exists) {
      if (exists.bundle_hash !== hash) throw new Error(`${b.topic.id} ${b.topic.version} is already stored with different content; bump topic.version.`);
      log(`  ${b.topic.id} ${b.topic.version} already ${exists.status}`);
      continue;
    }
    const d = await createTopicDraft(author, b);
    await submitTopic(author, d.topic_version_id);
    await publishTopic(reviewer, d.topic_version_id, `Seeded from content/topics/${b.topic.id}/pack.json`);
    log(`  published ${b.topic.id} ${b.topic.version} (${hash.slice(0, 12)})`);
  }
  for (const r of loadRubrics()) {
    const hash = sha256(canonicalJson(r));
    const [exists] = await sql<{ config_hash: string; status: string }[]>`SELECT config_hash, status FROM rp.conv_rubric_version WHERE tenant_id = ${tenant.id} AND rubric_id = ${r.rubric.id} AND version = ${r.rubric.version}`;
    if (exists) {
      if (exists.config_hash !== hash) throw new Error(`${r.rubric.id} ${r.rubric.version} is already stored with different content; bump rubric.version.`);
      log(`  rubric ${r.rubric.id} ${r.rubric.version} already ${exists.status}`);
      continue;
    }
    const d = await createRubricDraft(author, r);
    await submitRubric(author, d.rubric_version_id);
    await publishRubric(reviewer, d.rubric_version_id, `Seeded from content/rubrics/${r.rubric.id}/rubric.json`);
    log(`  published rubric ${r.rubric.id} ${r.rubric.version} (${hash.slice(0, 12)})`);
  }
}
