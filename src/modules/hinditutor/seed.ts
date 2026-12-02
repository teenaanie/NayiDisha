import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from '@/lib/db';
import { canonicalJson, sha256 } from '../roleplay/config/compile';
import { actorFor, type Actor } from '../roleplay/service/context';
import { validateDayPack } from './pack';
import { createPackDraft, publishPack, submitPack } from './service';

/**
 * Publishes content/hindi/day-N/pack.json into the demo tenant through the same draft, review, publish path the operator screen uses.
 * Idempotent: a version already published with the same content is skipped; the same version with different content is refused
 * (published versions are immutable, so a change needs a new version number). Run only after the roleplay seed, and in production
 * only after the deploy of the merge commit is READY.
 */
export const PACKS_DIR = join(process.cwd(), 'content', 'hindi');
const seat = async (tenantId: string, subject: string): Promise<Actor> => {
  const a = await actorFor(tenantId, subject);
  if (!a) throw new Error(`Seed account ${subject} is missing; run the roleplay seed first.`);
  return a;
};

export function loadDayPacks() {
  if (!existsSync(PACKS_DIR)) return [];
  return readdirSync(PACKS_DIR).filter((d) => /^day-\d+$/.test(d)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4))).map((d) => {
    const v = validateDayPack(JSON.parse(readFileSync(join(PACKS_DIR, d, 'pack.json'), 'utf8')));
    if (!v.ok) throw new Error(`${d}/pack.json does not validate: ${v.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
    return v.pack;
  });
}

export async function seedHindi(log: (s: string) => void = console.log) {
  const [tenant] = await sql<{ id: string }[]>`SELECT id FROM rp.tenant WHERE slug = 'nayidisha'`;
  if (!tenant) throw new Error('Tenant nayidisha is missing; run the roleplay seed first.');
  const author = await seat(tenant.id, 'synthetic:author.meera');
  const reviewer = await seat(tenant.id, 'synthetic:reviewer.rahul');
  for (const b of loadDayPacks()) {
    const hash = sha256(canonicalJson(b));
    const [exists] = await sql<{ bundle_hash: string; status: string }[]>`SELECT bundle_hash, status FROM rp.ht_pack_version WHERE tenant_id = ${tenant.id} AND pack_id = ${b.pack.id} AND version = ${b.pack.version}`;
    if (exists) {
      if (exists.bundle_hash !== hash) throw new Error(`${b.pack.id} ${b.pack.version} is already stored with different content; bump pack.version.`);
      log(`  ${b.pack.id} ${b.pack.version} already ${exists.status}`);
      continue;
    }
    const d = await createPackDraft(author, b);
    await submitPack(author, d.pack_version_id);
    await publishPack(reviewer, d.pack_version_id, `Seeded from content/hindi/day-${b.pack.day}/pack.json`);
    log(`  published ${b.pack.id} ${b.pack.version} (${hash.slice(0, 12)})`);
  }
}
