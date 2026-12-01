import { scopePage } from '@/lib/auth';
import { requestActor } from '@/modules/roleplay/service/auth';
import type { Actor } from '@/modules/roleplay/service/context';

/** Operations only: the app's operations identity, acting as its practice-coach user, which carries the operator role. */
export async function opsActor(): Promise<Actor> {
  await scopePage('ops');
  const actor = await requestActor();
  if (!actor || !actor.roles.includes('operator')) throw new Error('This page needs the operator role.');
  return actor;
}
