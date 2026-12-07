/** For practice accounts: how many conversations are left. Signing out is in the menu at the top of every page. */
export function PracticeBar({ email, left, limit }: { email: string; left: number; limit: number }) {
  return <section className={'note mb' + (left === 0 ? ' warn' : '')} aria-label="Your practice conversations">
    <strong>{left === 0 ? 'You have used all your practice conversations.' : `Practice conversations left: ${left} of ${limit}`}</strong>
    {left === 0 && <> You can still open your earlier reports under My conversations. Ask the practice team if you would like more.</>}
    <span className="small muted"> · {email}</span>
  </section>;
}
