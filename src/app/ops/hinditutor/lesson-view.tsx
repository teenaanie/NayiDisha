import type { DayPack, Step, Trio } from '@/modules/hinditutor/pack';

const KIND: Record<Step['kind'], string> = { greet: 'Greeting', teach: "Practise the day's phrase", reuse: 'Use it again with a different answer', invite: 'She asks a question', close: 'Goodbye' };

/** One line in all three forms, the way a child sees it, laid out for proofreading. */
function Line({ t, big }: { t: Trio; big?: boolean }) {
  return <div className="lv-line"><div className="lv-hindi" lang="hi" style={big ? { fontSize: 24 } : undefined}>{t.hindi}</div><div className="lv-roman">{t.roman}</div><div className="lv-english">{t.english}</div></div>;
}

/** What the program accepts as an answer, in words. */
function Expecting({ s }: { s: Step }) {
  if (!s.expect) return <span className="muted">No answer is asked for.</span>;
  if (s.expect.mode === 'any') return <>Any answer counts (for example her name).</>;
  return <>A <strong>full answer</strong> has a word from each of these groups: {(s.expect.groups ?? []).map((g, i) => <span key={i} className="lv-group">{g.join(' / ')}</span>)}{s.expect.min_words ? <> and is at least <strong>{s.expect.min_words} words</strong> long</> : null}.
    {s.expect.partial?.length ? <> A <strong>short answer</strong> (accepted, then the whole sentence is modelled) has at least one of these: <span className="lv-group">{s.expect.partial.join(' / ')}</span></> : null}</>;
}

/** A whole lesson: what it is for, every phrase, every step with the coach's lines, and the report wording. Nothing here is hidden from the review. */
export function LessonView({ pack, version, status }: { pack: DayPack; version: string; status?: string }) {
  const p = pack.pack;
  return <article className="lv" aria-label={`Day ${p.day}: ${p.title}`}>
    <header className="lv-head"><div className="nd-section-kicker">Day {p.day} · version {version}{status ? ` · ${status}` : ''}</div><h2 style={{ margin: '2px 0 6px' }}>{p.title}</h2>
      <p style={{ margin: 0 }}><strong>Goal:</strong> {p.goal}</p><p style={{ margin: 0 }}><strong>Situation:</strong> {p.situation}</p><p style={{ margin: 0 }}><strong>Evidence of success:</strong> {p.evidence}</p></header>

    <h3>Phrases she gets ready with</h3>
    <div className="lv-grid">{pack.phrases.map((x) => <Line key={x.id} t={x} />)}</div>
    {pack.words && pack.words.length > 0 && <><h3>Words to choose from</h3><div className="lv-grid">{pack.words.map((x, i) => <Line key={i} t={x} />)}</div></>}

    <h3>The conversation, step by step</h3>
    <p className="small muted">If she does not answer, Didi goes down the ladder in this order: ask, repeat, two choices, starter, model. <code>{'{name}'}</code> becomes her name; <code>___</code> is filled with her own word.</p>
    {pack.steps.map((s, i) => <section key={s.id} className="lv-step" aria-label={`Step ${i + 1}: ${KIND[s.kind]}`}>
      <div className="lv-steptitle"><strong>{i + 1}. {KIND[s.kind]}</strong> <span className="small muted">({s.id})</span></div>
      <div className="lv-label">Didi asks</div><Line t={s.ask} big />
      {s.expect && <><div className="lv-label">What counts as an answer</div><p className="small" style={{ margin: 0 }}><Expecting s={s} /></p></>}
      {s.choices && <><div className="lv-label">Two choices (second help)</div><div className="lv-grid">{s.choices.map((c, j) => <Line key={j} t={c} />)}</div></>}
      {s.starter && <><div className="lv-label">Sentence starter (third help)</div><Line t={s.starter} /></>}
      {s.model && <><div className="lv-label">Model sentence (last help, and the note under her line)</div><Line t={s.model} big /></>}
    </section>)}

    <h3>Didi&apos;s short reactions</h3>
    <p className="small muted">Used when the model is not asked or its line fails the checks. Always one of these, in turn.</p>
    <div className="lv-grid">{pack.acks.map((a, i) => <Line key={i} t={a} />)}</div>

    <h3>Wording in the report</h3>
    <p style={{ margin: '0 0 4px' }}><strong>Today I can…</strong> {pack.report.today_i_can}</p>
    <div className="lv-label">Try it again</div><Line t={pack.report.try_again} />
    <p className="small" style={{ margin: '6px 0 0' }}><strong>For the parent, one-minute activity:</strong> {pack.report.parent_activity}</p>
    <p className="small" style={{ margin: 0 }}><strong>When nothing needed help, the next step says:</strong> {pack.report.next_default}</p>

    <h3>Coach</h3>
    <p className="small" style={{ margin: 0 }}><strong>{pack.persona.name}:</strong> {pack.persona.style}</p>
    <ul className="small" style={{ margin: '4px 0 0' }}>{pack.guardrails.map((g, i) => <li key={i}>{g}</li>)}</ul>
  </article>;
}
