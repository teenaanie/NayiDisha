import Link from 'next/link';

/** The conversation coach's operations pages. */
export function ConversationsNav({ current }: { current: 'overview' | 'cost' | 'content' | 'calibration' | 'people' }) {
  const tabs = [['overview', '/ops/conversations', 'Conversations'], ['calibration', '/ops/conversations/calibration', 'Calibration'], ['cost', '/ops/conversations/cost', 'Cost'], ['people', '/ops/conversations/people', 'Practice accounts'], ['content', '/ops/conversations/content', 'Topics and rubric']] as const;
  return <nav className="btnrow mb" aria-label="Conversation coach">{tabs.map(([k, href, label]) => <Link key={k} href={href} className={'btn btn-sm' + (k === current ? ' btn-primary' : '')} aria-current={k === current ? 'page' : undefined}>{label}</Link>)}</nav>;
}
