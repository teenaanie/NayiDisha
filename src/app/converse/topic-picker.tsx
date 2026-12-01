'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Pill } from '../ui';

export interface PickerTopic { topic_id: string; title: string; category: string; level_min: string; level_max: string; summary: string; learner_brief: string; target_minutes: number }

/** Choose a topic from a list, read what it covers, then start. The pack itself is never sent to the browser. */
export function TopicPicker({ topics, initial, disabled }: { topics: PickerTopic[]; initial?: string; disabled?: boolean }) {
  const [id, setId] = useState(topics.some((t) => t.topic_id === initial) ? initial! : '');
  const chosen = topics.find((t) => t.topic_id === id);
  const categories = [...new Set(topics.map((t) => t.category))];
  return <section className="card cv-section"><div className="card-body">
    <label htmlFor="cv-topic-select"><strong>Choose a topic</strong></label>
    <select id="cv-topic-select" value={id} onChange={(e) => setId(e.target.value)} style={{ width: '100%', maxWidth: 520, display: 'block', margin: '6px 0 14px' }}>
      <option value="">Select a topic…</option>
      {categories.map((c) => <optgroup key={c} label={c}>{topics.filter((t) => t.category === c).map((t) => <option key={t.topic_id} value={t.topic_id}>{t.title}</option>)}</optgroup>)}
    </select>
    {!chosen && <p className="muted small">Pick a topic to see what it covers.</p>}
    {chosen && <div className="cv-topic" aria-live="polite">
      <h2 style={{ margin: 0 }}>{chosen.title}</h2>
      <div className="tags"><Pill tone="info">{chosen.level_min === chosen.level_max ? chosen.level_min : `${chosen.level_min}–${chosen.level_max}`}</Pill><Pill>{chosen.target_minutes} min</Pill><Pill tone="mute">{chosen.category}</Pill></div>
      <p><strong>What it covers.</strong> {chosen.summary}</p>
      {chosen.learner_brief && chosen.learner_brief !== chosen.summary && <p><strong>What to expect.</strong> {chosen.learner_brief}</p>}
      <div className="btnrow">{disabled ? <span className="small muted">No practice conversations left</span> : <Link className="btn btn-primary" href={`/converse/t/${chosen.topic_id}`} aria-label={`Start ${chosen.title}`}>Start</Link>}</div>
    </div>}
  </div></section>;
}
