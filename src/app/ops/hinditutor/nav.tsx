import Link from 'next/link';

/** The Hindi Tutor's own operations area: overview and conversations, parents, lessons, cost. */
export function HindiNav({ current }: { current: 'overview' | 'parents' | 'lessons' | 'cost' }) {
  const tabs = [['overview', '/ops/hinditutor', 'Conversations'], ['parents', '/ops/hinditutor/parents', 'Parents'], ['lessons', '/ops/hinditutor/lessons', 'Lessons'], ['cost', '/ops/hinditutor/cost', 'Cost']] as const;
  return <nav className="btnrow mb" aria-label="Hindi Tutor">{tabs.map(([k, href, label]) => <Link key={k} href={href} className={'btn btn-sm' + (k === current ? ' btn-primary' : '')} aria-current={k === current ? 'page' : undefined}>{label}</Link>)}</nav>;
}
