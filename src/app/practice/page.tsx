import { redirect } from 'next/navigation';
import { practiceActor } from '@/modules/conversation/public-auth';
import '../converse/converse.css';
import { PracticeSignIn } from './sign-in-form';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Spoken English practice' };

export default async function PracticePage() {
  if (await practiceActor()) redirect('/converse');
  return <main className="page" style={{ maxWidth: 520 }}>
    <div className="page-head"><div className="nd-section-kicker">Speak English with confidence</div><h1>Spoken English practice</h1>
      <p>Have a conversation with an AI partner and get feedback on how you speak. Sign in with your email: we send you a code, so there is no password to remember.</p></div>
    <PracticeSignIn />
    <p className="small muted mt">Your conversations are saved with your report. They can be read by you and by the NayiDisha practice team. An AI is both your partner and the assessor. You get a few practice conversations; the team can give you more.</p>
  </main>;
}
