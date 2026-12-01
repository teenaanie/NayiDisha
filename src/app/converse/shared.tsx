import Link from 'next/link';
import { requestActor } from '@/modules/roleplay/service/auth';
import type { Actor } from '@/modules/roleplay/service/context';
import { practiceActor } from '@/modules/conversation/public-auth';

export async function withActor(): Promise<Actor | null> {
  try { return (await requestActor()) ?? (await practiceActor()); } catch { return null; }
}

export function WhoAmI({ actor }: { actor: Actor }) {
  return <p className="small muted" aria-label="Current identity">Signed in as <strong>{actor.display_name}</strong> · {actor.roles.join(', ') || 'no roles'}</p>;
}

export function SignInFirst() {
  return <main className="page"><div className="page-head"><h1>Conversation practice</h1><p>Sign in to practise speaking English with an AI partner.</p></div>
    <div className="btnrow"><Link className="btn btn-primary" href="/practice">Sign in with your email</Link><Link className="btn" href="/sign-in">Candidate sign-in</Link></div></main>;
}

export function NotALearner({ actor }: { actor: Actor }) {
  return <main className="page"><div className="page-head"><h1>Conversation practice</h1><p>Your current identity has no learner role, so it cannot take a conversation. Sign in as a candidate to practise.</p></div><WhoAmI actor={actor} /></main>;
}

export const fmtMinutes = (ms: number) => { const m = Math.round(ms / 60000); return m < 1 ? 'under a minute' : `${m} min`; };
