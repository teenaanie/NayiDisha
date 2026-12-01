/**
 * Who a practice-account request is. A practice account has its own signed cookie and is only ever resolved
 * by the conversation coach's own pages and API: the rest of the app reads a different cookie, so a
 * practice account is nobody there. The account must be a learner, active, and have a practice record.
 */
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { sql } from '@/lib/db';
import { actorFor, type Actor } from '../roleplay/service/context';
import { PRACTICE_COOKIE, readPracticeCookie } from './public';

export async function practiceActor(): Promise<Actor | null> {
  const who = readPracticeCookie((await cookies()).get(PRACTICE_COOKIE)?.value);
  if (!who) return null;
  const [t] = await sql<{ id: string }[]>`SELECT id FROM rp.tenant WHERE slug = ${who.tenant}`;
  if (!t) return null;
  const actor = await actorFor(t.id, who.subject, randomUUID());
  if (!actor) return null;
  const [a] = await sql<{ status: string }[]>`SELECT status FROM rp.pub_account WHERE user_id = ${actor.user_id} AND tenant_id = ${t.id}`;
  if (!a || a.status !== 'active') return null;
  actor.roles = actor.roles.filter((r) => r === 'learner');   // whatever else a membership says, this account is a learner
  actor.managed_team_ids = [];
  return actor;
}
