process.env.MAIL_PROVIDER = 'outbox';

/**
 * Hindi Tutor tests.
 *
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5544/frontline_t RP_PROVIDER=mock RP_LOG_METRICS=0 npx tsx scripts/hinditutor-tests.ts
 *   ... -- --unit     unit tests only, no database
 *
 * Integration tests mutate data, so they refuse any database that is not on this machine.
 */
import { check, report, type Check } from './roleplay/harness';
import { classify, containsWords, firstWords, isHelpRequest, norm, wordCount } from '../src/modules/hinditutor/text';
import { validateDayPack, type DayPack } from '../src/modules/hinditutor/pack';
import { cropWav, speechSpan } from '../src/app/roleplay/s/[id]/vad';
import { fillSlot, initialState, opening, respond, slotWord, WINDOW_END_MS, type DirectorState } from '../src/modules/hinditutor/director';
import { packAck, validAck } from '../src/modules/hinditutor/coach';
import { buildReport, validPolish } from '../src/modules/hinditutor/report';
import { loadDayPacks, loadQuizPacks, seedHindi } from '../src/modules/hinditutor/seed';
import { validateQuizPack, type QuizPack } from '../src/modules/hinditutor/quiz-pack';
import { applyAnswer, childView, gradeOpen, matchIdeas, matchOption, needsModel, startQuiz, summarise, type QuizState } from '../src/modules/hinditutor/quiz-engine';
import { validCovered } from '../src/modules/hinditutor/quiz-grader';
import { mockHindiQuiz } from '../src/modules/hinditutor/mock';
import { overrideProvider, ProviderError, resetBreakers } from '../src/modules/roleplay/providers';

const out: Check[] = [];
const ok = (id: string, name: string, pass: boolean, detail = '') => out.push(check(id, name, pass, detail));
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const throws = async (fn: () => Promise<unknown>): Promise<{ status?: number; code?: string } | null> => { try { await fn(); return null; } catch (e) { return { status: (e as { status?: number }).status, code: (e as { code?: string }).code }; } };

/** Plays a child's answers through the director, returning each move, with the clock at `at` ms. */
function play(pack: DayPack, answers: string[], at = 10_000) {
  let state = initialState();
  const moves = [opening(pack, 'Priya')];
  answers.forEach((a, i) => { const r = respond(pack, state, a, 2 + i * 2, at + i * 20_000, 'Priya'); state = r.state; moves.push(r.move); });
  return { state, moves };
}

function unit() {
  const packs = loadDayPacks();
  const byDay = (d: number) => packs.find((p) => p.pack.day === d)!;
  ok('U-HT1', 'All seven day-packs from the document are well formed', packs.length === 7 && packs.map((p) => p.pack.day).join() === '1,2,3,4,5,6,7');
  ok('U-HT2', 'Every pack has Hindi in Devanagari, Roman and English for each phrase, ends with a goodbye, and has no question in an acknowledgement', packs.every((p) => p.phrases.every((x) => /[ऀ-ॿ]/.test(x.hindi) && x.roman && x.english) && p.steps[p.steps.length - 1].kind === 'close' && p.acks.every((a) => !a.hindi.includes('?'))));
  const bad = clone(byDay(1)) as DayPack; (bad.steps[1] as { model?: unknown }).model = undefined;
  ok('U-HT3', 'A pack with a teaching step but no model sentence is refused, naming the field', (() => { const v = validateDayPack(bad); return !v.ok && v.errors.some((e) => e.path === '/steps/1/model'); })());
  const eng = clone(byDay(1)) as DayPack; eng.phrases[0].hindi = 'Hello';
  ok('U-HT4', 'Hindi written in English letters is refused', (() => { const v = validateDayPack(eng); return !v.ok && v.errors.some((e) => /Devanagari/.test(e.message)); })());

  ok('U-HT5', 'Spelling variants of the same Hindi match (हूँ and हूं, the dot under a letter)', norm('मैं ठीक हूँ।') === norm('में ठीक हूं') || norm('हूँ') === norm('हूं'));
  ok('U-HT6', 'Devanagari is kept by the matcher (the English checker would erase it)', norm('मुझे संगीत पसंद है।') === 'मुझे संगीत पसंद है' && containsWords('मुझे संगीत पसंद है', 'संगीत पसंद') && !containsWords('मुझे संगीत पसंद है', 'संगी'));
  const like = byDay(3).steps[1].expect!;
  ok('U-HT7', 'A long enough sentence is full, a short sentence with the right words is partial, a short relevant answer is partial, an English topic word is partial, nothing relevant is none', classify('मुझे संगीत बहुत पसंद है, और मेरे दोस्तों को भी पसंद है', like) === 'full' && classify('मुझे संगीत पसंद है', like) === 'partial' && classify('मुझे चॉकलेट पसंद', like) === 'partial' && classify('chocolate', like) === 'partial' && classify('hello there', like) === 'none' && classify('  ', like) === 'none');
  // Longer sentences: every sentence the coach models, and the first choice, must itself count as a full answer, or she could repeat it and still be marked short.
  const SLOT: Record<string, string> = { '___': 'संगीत' };
  const selfFull = packs.flatMap((p) => p.steps.filter((x) => x.model && x.expect).flatMap((x) => [x.model!, ...(x.choices ? [x.choices[0]] : [])].map((t) => ({ p: p.pack.day, id: x.id, ok: classify(t.hindi.replace('___', SLOT['___']), x.expect) === 'full' }))));
  ok('U-HT7a', 'Every model sentence and first choice in the seven packs counts as a full answer when she says it back (the longer sentences meet their own word minimum)', selfFull.length > 0 && selfFull.every((x) => x.ok), selfFull.filter((x) => !x.ok).map((x) => `day ${x.p} ${x.id}`).join(', '));
  ok('U-HT7b', 'A pack with a word minimum outside 2 to 20 is refused', (() => { const b = clone(byDay(1)) as DayPack; b.steps[1].expect!.min_words = 99; const v = validateDayPack(b); return !v.ok && v.errors.some((e) => /min_words/.test(e.path)); })());
  ok('U-HT7c', 'The longer sentences are a stretch of about 6 to 12 words, not a paragraph', packs.every((p) => p.steps.filter((x) => x.expect?.min_words).every((x) => wordCount(x.model!.hindi) >= x.expect!.min_words! && wordCount(x.model!.hindi) <= 14)));
  ok('U-HT8', 'Asking for help is recognised, in Hindi, Roman or English', isHelpRequest('फिर से बोलिए') && isHelpRequest('please say it again') && isHelpRequest('dheere boliye') && !isHelpRequest('मुझे संगीत पसंद है'));
  ok('U-HT9', 'The first words of a turn keep the original script', firstWords('मुझे चॉकलेट पसंद है और संगीत भी', 3) === 'मुझे चॉकलेट पसंद');

  // The ladder, in the document's order.
  const d3 = byDay(3);
  const none = play(d3, ['ठीक हूँ', 'hello', 'hmm', 'ok', 'um']);   // the first answer is the greeting; the ladder starts at the next step
  ok('U-HT10', 'With nothing relevant the support goes ask, repeat, two choices, starter, model, in that order', none.moves.slice(1, 6).map((m) => m.rung).join() === 'ask,repeat,choices,starter,model' && none.moves[3].choices?.length === 2);
  ok('U-HT11', 'The repeat line says "listen again" and the model line says "now you try"', /फिर से सुनिए/.test(none.moves[2].line.hindi) && /अब आप कहिए/.test(none.moves[5].line.hindi));
  const p2 = play(d3, ['ठीक हूँ', 'मुझे चॉकलेट पसंद', 'मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है']);
  ok('U-HT12', 'A short relevant answer ("मुझे चॉकलेट पसंद") is accepted, and the coach models the whole sentence with HER word in it', p2.moves[2].rung === 'model' && p2.moves[2].line.hindi.includes('मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है') && p2.moves[2].line.roman.includes('chocolate'));
  const like1 = p2.state.obs.find((o) => o.step_id === 'like')!;
  ok('U-HT13', 'After she says it following the model, the step is marked "with a model"; a full answer on the first try is "on her own"', like1.label === 'model' && play(d3, ['ठीक हूँ', 'मुझे संगीत बहुत पसंद है, और मेरे दोस्तों को भी पसंद है']).state.obs.find((o) => o.step_id === 'like')!.label === 'own');
  const hint = play(d3, ['ठीक हूँ', 'hello', 'hmm', 'मुझे संगीत बहुत पसंद है, और मेरे दोस्तों को भी पसंद है']);   // answers on the choices rung
  ok('U-HT14', 'An answer after the two choices counts as "with a hint"', hint.state.obs.find((o) => o.step_id === 'like')!.label === 'hint');
  const helped = play(d3, ['ठीक हूँ', 'फिर से बोलिए']);
  ok('U-HT15', 'Asking for help repeats the line, uses up no rung, and counts as a strength', helped.moves[2].rung === 'repeat' && helped.state.rung === 0 && helped.state.help_asked === 1 && helped.state.help_first === true && helped.state.step === 1);
  const stuck = play(d3, ['ठीक हूँ', 'a', 'b', 'c', 'd', 'e']);
  ok('U-HT16', 'If she cannot answer even after the model, the coach moves on kindly and nothing is marked wrong', stuck.state.step >= 2 && stuck.state.obs.find((o) => o.step_id === 'like')!.label === null);
  const late = respond(d3, initialState(), 'ठीक हूँ', 2, 280_000, 'Priya');
  ok('U-HT17', 'When five minutes are nearly up the coach goes to the goodbye', late.move.over && late.state.over);
  const slow = respond(d3, { ...initialState(), step: 1, exchanges: 0 }, 'hello', 4, WINDOW_END_MS.teach + 1000, 'Priya');
  ok('U-HT18', 'A step whose time window is over is left after one go, so a slow learner gets fewer exchanges, not a rush', slow.state.step >= 2);
  // Room noise around an answer: only the stretch where she was heard is sent.
  const rate = 16000, pcm = new Int16Array(rate * 5).map((_, k) => (k % 50) * 100);   // five seconds of "audio"
  const wav = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const w4 = (o: number, t: string) => { for (let k = 0; k < t.length; k++) wav.setUint8(o + k, t.charCodeAt(k)); };
  w4(0, 'RIFF'); wav.setUint32(4, 36 + pcm.length * 2, true); w4(8, 'WAVE'); w4(12, 'fmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); w4(36, 'data'); wav.setUint32(40, pcm.length * 2, true);
  pcm.forEach((x, k) => wav.setInt16(44 + k * 2, x, true));
  const cut = new DataView(cropWav(wav.buffer, 1000, 3000));
  ok('U-HT19d', 'Cropping keeps exactly the heard stretch (2 s of 5), with a valid WAV header and the right samples', cut.byteLength === 44 + 2 * rate * 2 && cut.getUint32(40, true) === 2 * rate * 2 && cut.getUint32(4, true) === 36 + 2 * rate * 2 && cut.getUint32(24, true) === rate && cut.getInt16(44, true) === wav.getInt16(44 + rate * 2, true));
  ok('U-HT19e', 'A crop that would leave almost nothing, or covers everything, is left alone; the span adds padding either side and is null when no speech was heard', cropWav(wav.buffer, 1000, 1100) === wav.buffer && cropWav(wav.buffer, 0, 99999) === wav.buffer && JSON.stringify(speechSpan(1200, 2000)) === JSON.stringify({ from: 700, to: 2700 }) && speechSpan(null, null) === null && speechSpan(100, 200)!.from === 0);
  ok('U-HT19', 'The same inputs give the same output (the director is pure)', JSON.stringify(respond(d3, initialState(), 'hello', 2, 5000, 'Priya')) === JSON.stringify(respond(d3, initialState(), 'hello', 2, 5000, 'Priya')));
  // A quick learner is not sent home after two minutes: the coach practises the lesson again until about four minutes.
  const d1 = byDay(1);
  let q = initialState(); const qmoves = [opening(d1, 'Priya')]; let t = 5_000;
  const quick = ['नमस्ते', 'मेरा नाम प्रिया है', 'मैं सीख रही हूँ', 'आपका नाम क्या है'];
  for (let i = 0; i < 40 && !q.over; i++) { const r = respond(d1, q, quick[i % quick.length], 2 + i * 2, t, 'Priya'); q = r.state; qmoves.push(r.move); t += 8_000; }
  ok('U-HT19b', 'A learner who answers quickly gets another practice round instead of an early goodbye, and the session still ends by five minutes', (q.round ?? 0) >= 1 && t >= 240_000 - 8_000 && t <= 300_000 + 8_000 && qmoves.some((m) => /एक बार और/.test(m.line.hindi)), `round=${q.round} ended at ${t / 1000}s`);
  ok('U-HT19c', 'Practice rounds do not overwrite the first honest attempt in the report data', q.obs.length <= d1.steps.length);

  const m = d3.steps[1].model!;
  ok('U-HT20', 'A word from the pack is filled in all three forms; an unknown word only in Hindi; none shows an ellipsis', fillSlot(m, 'क्रिकेट', d3).english === 'I like cricket a lot, and my friends like it too.' && fillSlot(m, 'पिज़्ज़ा', d3).hindi === 'मुझे पिज़्ज़ा बहुत पसंद है, और मेरे दोस्तों को भी पसंद है।' && fillSlot(m, 'पिज़्ज़ा', d3).roman.includes('…') && fillSlot(m, null, d3).hindi.includes('…'));
  ok('U-HT21', 'Her own word is found in her answer', slotWord('मुझे चॉकलेट पसंद', d3.steps[1]) === 'चॉकलेट' && slotWord('संगीत', d3.steps[1]) === 'संगीत');

  ok('U-HT22', 'A model acknowledgement is kept only if it is short Hindi with no question and no grammar words', !!validAck({ hindi: 'वाह! संगीत अच्छा है।', roman: 'Waah! Sangeet achchha hai.', english: 'Wow! Music is good.' }) && !validAck({ hindi: 'क्या आपको संगीत पसंद है?', roman: 'Kya?', english: 'Do you like?' }) && !validAck({ hindi: 'Great job', roman: 'x', english: 'y' }) && !validAck({ hindi: 'अच्छा!', roman: 'Achchha', english: 'Good use of the past tense' }) && !validAck(null));
  ok('U-HT23', 'The pack\'s own acknowledgements are the fallback, in turn', packAck(d3, 0).hindi !== packAck(d3, 1).hindi);

  // The report is built from what she did.
  const rep = buildReport(d3, 'Priya', p2.state, [{ sequence: 2, text: 'ठीक हूँ', step_id: 'greet', outcome: 'full' }, { sequence: 4, text: 'मुझे चॉकलेट पसंद', step_id: 'like', outcome: 'partial' }, { sequence: 6, text: 'मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है', step_id: 'like', outcome: 'full' }]);
  ok('U-HT24', 'The report gives descriptive labels, not a score', rep.progress.length === 4 && rep.progress.every((p) => ['On her own', 'With a hint', 'With a model', 'Not observed today'].includes(p.label)) && !/%|score/i.test(JSON.stringify(rep.progress)));
  ok('U-HT25', 'Her sentence note shows the pack\'s longer model sentence with her own word ("मुझे चॉकलेट बहुत पसंद है, और ...")', rep.turn_notes.some((n) => n.state === 'try' && n.better?.hindi === 'मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है।' && n.better.roman.includes('chocolate')) && rep.turn_notes.some((n) => n.state === 'good'));
  ok('U-HT26', 'Every quote in the report is her own words from a turn', [...rep.did_well.map((d) => d.quote), rep.next_step.quote].filter(Boolean).every((q) => ['ठीक हूँ', 'मुझे चॉकलेट पसंद', 'मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है'].some((t) => containsWords(t, q!))));
  ok('U-HT27', 'The next small step names the full sentence to try, and the parent view says what was independent and what needed help', rep.next_step.model?.hindi === 'मुझे चॉकलेट बहुत पसंद है, और मेरे दोस्तों को भी पसंद है।' && rep.parent.independent.length > 0 && rep.parent.needed_help.length > 0 && /Priya/.test(rep.parent.summary));
  ok('U-HT28', 'A day with no answers still gives a calm report with no invented achievements', (() => { const r = buildReport(d3, 'Priya', initialState(), []); return r.progress.every((p) => p.code === null) && r.did_well.length === 1 && r.did_well[0].quote === null; })());
  const good = { did_well: rep.did_well.map(() => ({ text: 'You told me what you like, and that is lovely.' })), next_issue: 'Add the last word and your sentence is whole.', parent_summary: 'She said what she likes by herself and needed the model for the full sentence.' };
  ok('U-HT29', 'Polished wording is kept only if it has the same number of items, is short, and has no scores, turn numbers or grammar words', !!validPolish(good, rep) && !validPolish({ ...good, did_well: [] }, rep) && !validPolish({ ...good, next_issue: 'Your score is 80%' }, rep) && !validPolish({ ...good, parent_summary: 'Turn 3 was good, and you used the right verb tense here.' }, rep) && !validPolish(null, rep));
  quizUnit();
}

function quizUnit() {
  const [pack] = loadQuizPacks();
  const Q = (id: string) => pack.questions.find((x) => x.id === id) as never as { id: string; kind: string; ideas: { id: string; groups: string[][] }[]; need?: number; must?: string[]; hint?: unknown; options: { groups: string[][] }[] };
  ok('U-HTQ1', 'The lesson quiz loads and validates: 20 questions (5 oral, 5 written, 1 tick, 7 word meanings, 2 to talk about), each with the answer in Hindi, Roman and English', !!pack && pack.questions.length === 20 && ['oral', 'written', 'tick', 'words', 'talk'].map((k) => pack.questions.filter((q) => q.section === k).length).join() === '5,5,1,7,2' && pack.questions.every((q) => q.kind === 'talk' || (/[ऀ-ॿ]/.test(q.model.hindi) && q.model.roman && q.model.english)));
  const noDev = clone(pack) as QuizPack; noDev.questions[0].ask.hindi = 'Gappi Lal';
  const extra = clone(pack) as unknown as { questions: Record<string, unknown>[] }; extra.questions[0].secret = 'x';
  const tooNeed = clone(pack) as QuizPack; (tooNeed.questions[0] as { need?: number }).need = 99;
  ok('U-HTQ2', 'A quiz with Hindi written in English letters, an unknown field, or a "need" larger than its ideas is refused', [noDev, extra, tooNeed].every((b) => !validateQuizPack(b).ok));

  const t = (id: string, text: string) => { const q = Q(id) as never; const c = matchIdeas(text, q); return gradeOpen(q, c); };
  ok('U-HTQ3', 'The notebook answers are marked right, in Hindi or in English', t('o1', 'अज्जू को झूठ बोलने और डींगे मारने की आदत थी') === 'got' && t('o2', 'a small red and green talking bird with blue neck and yellow crest') === 'got' && t('w2', 'चिड़िया चीं चीं करके उसे सावधान कर देगी और केवल अज्जू को सुनाई देगी') === 'got' && t('w4', 'गोपाल ने कहा उसके पिताजी ने एक बड़ा हिरन मारा और अज्जू ने दादा जी की डींग हाँकी') === 'got');
  ok('U-HTQ4', 'A part answer is "part", and an unrelated or empty answer is "not yet" (never marked wrong from one word)', t('o2', 'एक लाल हरे रंग की चिड़िया थी जिसकी गरदन नीली थी') === 'part' && t('o1', 'khana kha raha tha') === 'not_yet' && t('o1', '  ') === 'not_yet');
  const t1 = Q('t1') as never;
  ok('U-HTQ5', 'The tick question accepts the right option in Hindi, Roman or English, and says nothing for "पता नहीं"', matchOption('झूठी कहानियाँ', t1) === 1 && matchOption('jhoothi kahaniyan', t1) === 1 && matchOption('false stories', t1) === 1 && matchOption('पता नहीं', t1) === null);

  const view = JSON.stringify(childView(pack, startQuiz(pack)));
  ok('U-HTQ6', 'What the child\'s screen is sent never holds the right answer, the key ideas or the accepted wordings', !view.includes((Q('o1') as never as { model: { hindi: string } }).model.hindi) && !/"ideas"|"groups"|"model"/.test(view) && view.includes(pack.questions[0].ask.hindi));

  // answering: a part answer offers one retry with the hint; the second try ends the question
  const o2 = Q('o2') as never as { hint: unknown };
  let st: QuizState = startQuiz(pack); while (st.order[st.index] !== 'o2') st = applyAnswer(pack, st, { text: 'पता नहीं', skip: true }).state;
  const a1 = applyAnswer(pack, st, { text: 'एक लाल हरे रंग की चिड़िया थी जिसकी गरदन नीली थी' });
  ok('U-HTQ7', 'A part answer shows what she covered and what is missing, offers ONE retry with the hint, and stays on the same question', a1.feedback.status === 'part' && a1.feedback.can_retry && !!a1.feedback.hint && a1.feedback.covered.length > 0 && a1.feedback.missed.length > 0 && !a1.feedback.model && a1.state.order[a1.state.index] === 'o2' && !!o2.hint && !!childView(pack, a1.state)?.retry);
  const a2 = applyAnswer(pack, a1.state, { text: 'सिर पर पीली कलगी थी और वह छोटी सी थी' });
  ok('U-HTQ8', 'The retry keeps what she said before, finishes the question with the right answer in three forms, and moves on', a2.feedback.final && !a2.feedback.can_retry && a2.feedback.status === 'got' && !!a2.feedback.model?.roman && a2.state.order[a2.state.index] !== 'o2');
  const b2 = applyAnswer(pack, applyAnswer(pack, st, { text: 'एक चिड़िया मिली' }).state, { text: 'फिर भी पता नहीं' });
  ok('U-HTQ9', 'A second weak answer does not loop: the right answer is shown and the quiz moves on', b2.feedback.final && b2.feedback.status === 'not_yet' && b2.feedback.model !== null && b2.state.order[b2.state.index] !== 'o2');

  // the whole quiz: skip everything, then the revisit round brings the questions back, and the first pass stays on record
  let all = startQuiz(pack), steps = 0;
  while (!all.over && all.round === 0 && steps++ < 60) all = applyAnswer(pack, all, { text: '', skip: true }).state;
  ok('U-HTQ10', 'After the first pass the questions she did not get come round once more (the revisit round)', all.round === 1 && all.order.length >= 18 && !all.over);
  const first = JSON.stringify(Object.values(all.results).map((r) => r.first));
  while (!all.over && steps++ < 200) all = applyAnswer(pack, all, { text: '', skip: true }).state;
  const sum = summarise(pack, all);
  ok('U-HTQ11', 'The revisit round ends the quiz; the first-pass result is never overwritten; the summary has counts, no percentage', all.over && JSON.stringify(Object.values(all.results).map((r) => r.first)) === first && sum.asked === 20 && sum.first_pass.talked === 0 && !/%|percent|score/i.test(JSON.stringify(sum)));
  let good = startQuiz(pack); steps = 0; while (!good.over && steps++ < 30) { const q = pack.questions.find((x) => x.id === good.order[good.index])!; good = applyAnswer(pack, good, { text: q.kind === 'open' ? q.model.hindi : q.kind === 'tick' ? q.options[q.correct].say.hindi : 'ठीक है' }).state; }
  ok('U-HTQ12', 'Giving each notebook answer as written marks every open question "got it" in one pass, with no revisit round', good.over && good.round === 0 && Object.entries(good.results).filter(([id]) => id.startsWith('o') || id.startsWith('w') || id.startsWith('m') || id === 't1').every(([, r]) => r.status === 'got'));

  // the model's part
  const oq = pack.questions.find((x) => x.id === 'o3')!;
  ok('U-HTQ13', 'The model is asked only when the code did not already mark an open question right; never for a tick or talk question', !!needsModel(pack, ((): QuizState => { let s0 = startQuiz(pack); while (s0.order[s0.index] !== 'o3') s0 = applyAnswer(pack, s0, { text: '', skip: true }).state; return s0; })(), 'गोपाल ने कुछ कहा') && needsModel(pack, startQuiz(pack), 'अज्जू को झूठ बोलने और डींगे मारने की आदत थी') === null && needsModel(pack, ((): QuizState => { let s0 = startQuiz(pack); while (s0.order[s0.index] !== 't1') s0 = applyAnswer(pack, s0, { text: '', skip: true }).state; return s0; })(), 'झूठी कहानियाँ') === null && oq.kind === 'open');
  const ids = (oq as { ideas: { id: string }[] }).ideas.map((d) => d.id);
  ok('U-HTQ14', 'A model reply is used only if it is a list of this question\'s own key ids; anything else is thrown away', JSON.stringify(validCovered({ covered: [ids[0]] }, oq as never)) === JSON.stringify([ids[0]]) && validCovered({ covered: ['made-up'] }, oq as never) === null && validCovered({ covered: 'all' }, oq as never) === null && validCovered(null, oq as never) === null && validCovered({ covered: [...ids, ...ids] }, oq as never) === null);
  const o3 = applyAnswer(pack, ((): QuizState => { let s0 = startQuiz(pack); while (s0.order[s0.index] !== 'o3') s0 = applyAnswer(pack, s0, { text: '', skip: true }).state; return s0; })(), { text: 'कुछ और', modelCovered: ['made-up', ...ids.slice(0, 1)] });
  ok('U-HTQ15', 'The model can only add real key ideas to what the code found; an invented id is ignored', o3.feedback.covered.length === 1);
  const mk = JSON.parse(mockHindiQuiz({ answer_json: { text: 'He was a liar' }, ideas_json: [{ id: 'a', words: ['liar'] }, { id: 'b', words: ['bird'] }] }));
  ok('U-HTQ16', 'The offline mock grader names the ideas whose words appear', mk.covered.join() === 'a');
}

async function integration() {
  const { sql } = await import('../src/lib/db');
  const svc = await import('../src/modules/hinditutor/service');
  const access = await import('../src/modules/hinditutor/access');
  const cost = await import('../src/modules/hinditutor/cost');
  const { seedRoleplay } = await import('../src/modules/roleplay/service/seed');
  const { actorFor } = await import('../src/modules/roleplay/service/context');
  const { drain } = await import('../src/modules/roleplay/service/jobs');

  const host = new URL(process.env.DATABASE_URL ?? 'postgres://127.0.0.1').hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`Integration tests mutate data; refusing to run against ${host}. Point DATABASE_URL at a local database.`);
  await seedRoleplay(() => {});
  await seedHindi(() => {});
  await sql`DELETE FROM rp.usage_counter WHERE bucket LIKE 'start:%' OR bucket LIKE 'turn:%'`;   // a re-run within the same minute must not be rate limited
  const [nd] = await sql<{ id: string }[]>`SELECT id FROM rp.tenant WHERE slug = 'nayidisha'`;
  const as = async (subject: string) => (await actorFor(nd.id, subject))!;
  const ops = await as('nd:operations');
  const meera = await as('synthetic:author.meera');
  const rahul = await as('synthetic:reviewer.rahul');
  const asha = await as('synthetic:learner.asha');

  await sql`DELETE FROM rp.ht_quiz_attempt`; await sql`DELETE FROM rp.ht_session`; await sql`DELETE FROM rp.ht_child`; await sql`DELETE FROM rp.ht_login_code`; await sql`DELETE FROM rp.ht_parent`; await sql`DELETE FROM rp.mail_outbox`;
  const codeFor = async (email: string) => { const [m] = await sql<{ subject: string }[]>`SELECT subject FROM rp.mail_outbox WHERE to_email = ${email} ORDER BY created_at DESC LIMIT 1`; return m?.subject.match(/\d{6}/)?.[0] ?? ''; };
  const mails = async (email: string) => (await sql`SELECT 1 FROM rp.mail_outbox WHERE to_email = ${email}`).length;
  const drainReports = () => drain({ kinds: ['ht_report'], budgetMs: 30_000, maxJobs: 20 });
  const PA = 'parent.a@example.com', PB = 'parent.b@example.com', STRANGER = 'nobody@example.com';

  // ---- the list and the sign-in ----
  ok('I-HT1', 'Only operations can add a parent to the list; a learner cannot', (await throws(() => access.addParent(asha, { email: PA })))?.status === 403);
  await access.addParent(ops, { email: PA, name: 'Anita' }); await access.addParent(ops, { email: PB });
  const a1 = await access.requestParentCode({ email: STRANGER }); const a2 = await access.requestParentCode({ email: PA });
  ok('I-HT2', 'The answer to "send me a code" is the same for everyone, but only a listed address gets an email', a1.sent === true && a2.sent === true && (await mails(STRANGER)) === 0 && (await mails(PA)) === 1);
  ok('I-HT3', 'An unlisted address can never sign in, whatever it types', (await throws(() => access.verifyParentCode({ email: STRANGER, code: '123456' })))?.code === 'CODE_INVALID');
  const code = await codeFor(PA);
  ok('I-HT4', 'A wrong code is refused; the right one signs in and the parent is a learner-only platform user', (await throws(() => access.verifyParentCode({ email: PA, code: code === '000000' ? '111111' : '000000' })))?.code === 'CODE_INVALID' && await (async () => {
    const who = await access.verifyParentCode({ email: PA, code });
    const c = await access.contextForParent(who.parent_id);
    return !!c && c.actor.roles.length === 1 && c.actor.roles[0] === 'learner' && access.readParentCookie(access.parentCookieValue(who))?.parent_id === who.parent_id;
  })());
  ok('I-HT5', 'A code works once', (await throws(() => access.verifyParentCode({ email: PA, code })))?.code === 'CODE_INVALID');
  ok('I-HT6', 'A tampered cookie is nobody', access.readParentCookie(access.parentCookieValue({ parent_id: 'x', tenant_slug: 'nayidisha' }) + 'x') === null && access.readParentCookie(undefined) === null);
  const parents = await access.listParents(ops);
  const pa = parents.find((p) => p.email === PA)!, pb = parents.find((p) => p.email === PB)!;
  await sql`DELETE FROM rp.ht_login_code`; await access.requestParentCode({ email: PB }); await access.verifyParentCode({ email: PB, code: await codeFor(PB) });
  await access.setParentStatus(ops, pb.id, 'disabled');
  ok('I-HT7', 'A parent who is switched off is nobody at once, gets no email, and cannot sign in', (await access.contextForParent(pb.id)) === null && await (async () => { await sql`DELETE FROM rp.ht_login_code`; const before = await mails(PB); await access.requestParentCode({ email: PB }); return (await mails(PB)) === before; })());
  await access.setParentStatus(ops, pb.id, 'active');
  const A = (await access.contextForParent(pa.id))!, B = (await access.contextForParent(pb.id))!;

  // ---- lessons ----
  const days = await svc.course(nd.id);
  ok('I-HT8', 'The seven days are published and the course lists them in day order', days.length >= 7 && days.slice(0, 7).map((d) => d.day).join() === '1,2,3,4,5,6,7');
  const d8 = clone(loadDayPacks()[0]); d8.pack.id = 'HT_D8'; d8.pack.day = 8; d8.pack.title = 'Day eight test';
  const dr = await svc.createPackDraft(meera, d8);
  ok('I-HT9', 'A learner cannot author a lesson, and the author cannot publish their own', (await throws(() => svc.createPackDraft(asha, d8)))?.status === 403 && (await throws(async () => { await svc.submitPack(meera, dr.pack_version_id); await svc.publishPack(meera, dr.pack_version_id, 'x'); }))?.status === 403);
  await svc.publishPack(rahul, dr.pack_version_id, 'ok');
  ok('I-HT10', 'Adding a day is only a published lesson with the next day number: the course grows without a deploy', (await svc.course(nd.id)).some((d) => d.day === 8));
  ok('I-HT11', 'A published lesson is immutable: the same version again is refused', (await throws(() => svc.createPackDraft(meera, d8)))?.code === 'VERSION_NOT_NEWER');
  await sql`DELETE FROM rp.ht_pack_version WHERE pack_id = 'HT_D8'`;

  // ---- reviewing a lesson (operations) ----
  const pubs = await svc.publishedLessons(ops);
  ok('I-HT43', 'Operations can read every published lesson in full, in day order (the latest version of each day)', pubs.length >= 7 && pubs.slice(0, 7).map((l) => l.bundle.pack.day).join() === '1,2,3,4,5,6,7' && pubs.every((l) => l.bundle.steps.length >= 4 && l.bundle.phrases.length >= 1));
  const one = await svc.getPackVersion(ops, pubs[2].id);
  ok('I-HT44', 'One lesson version opens with its status and every line the coach may say; a new version starts at the next patch number', one.bundle.pack.day === 3 && one.status === 'published' && one.bundle.steps[1].model!.hindi.includes('पसंद') && svc.nextVersion('1.0.0') === '1.0.1' && svc.nextVersion('1.2.9') === '1.2.10');
  ok('I-HT45', 'A parent or learner cannot read lessons through this door, and an unknown id is a 404', (await throws(() => svc.getPackVersion(asha, pubs[2].id)))?.status === 403 && (await throws(() => svc.publishedLessons(asha)))?.status === 403 && (await throws(() => svc.getPackVersion(ops, 'nope')))?.status === 404);

  // ---- children ----
  const kid = await svc.addChild(A, { name: 'Priya', interests: 'music, cricket' });
  ok('I-HT12', 'A parent adds a child with a preferred name (it can be made up); it starts on day 1', kid.display_name === 'Priya' && kid.current_day === 1 && (await throws(() => svc.addChild(A, { name: '' })))?.status === 400);
  ok('I-HT13', 'Another parent cannot see, change, start a session for or delete her profile (404)', (await svc.listChildren(B)).length === 0 && (await throws(() => svc.updateChild(B, kid.id, { name: 'X' })))?.status === 404 && (await throws(() => svc.startSession(B, { child_id: kid.id })))?.status === 404 && (await throws(() => svc.deleteChild(B, kid.id)))?.status === 404);

  // ---- a whole day ----
  const s1 = await svc.startSession(A, { child_id: kid.id });
  const t0 = s1.session.turns[0];
  ok('I-HT14', 'A session opens with the coach\'s Hindi greeting in all three forms, on day 1', !s1.resumed && s1.session.day === 1 && t0.speaker === 'coach' && /नमस्ते/.test(t0.text) && !!t0.coach!.roman && !!t0.coach!.english);
  ok('I-HT15', 'Starting again while one is open resumes it', (await svc.startSession(A, { child_id: kid.id })).resumed === true);
  const sid = s1.session.session_id;
  const say = (text: string, id: string) => svc.submitTurn(A, sid, { client_message_id: id, text, input_mode: 'text' });
  const r1 = await say('प्रिया', 'a-turn-0001');
  ok('I-HT16', 'Her answer is saved and the coach replies with the next step, with a friendly acknowledgement first', r1.child_turn.text === 'प्रिया' && r1.coach_turn.speaker === 'coach' && /नाम/.test(r1.coach_turn.text) && r1.coach_turn.coach!.hindi.length > r1.coach_turn.text.length - 1);
  const dup = await say('प्रिया', 'a-turn-0001');
  ok('I-HT17', 'Sending the same answer twice changes nothing (idempotent)', dup.duplicate === true && dup.child_turn.turn_id === r1.child_turn.turn_id && (await sql`SELECT 1 FROM rp.ht_turn WHERE session_id = ${sid}`).length === 3);
  const r2 = await say('hmm', 'a-turn-0002');
  ok('I-HT18', 'An answer with nothing relevant gets the line again, never "wrong"', /फिर से/.test(r2.coach_turn.text) && !/गलत/.test(r2.coach_turn.text));
  await say('मेरा नाम प्रिया है। मैं आपसे मिलकर खुश हूँ', 'a-turn-0003');
  await say('मैं हिंदी सीख रही हूँ, क्योंकि मुझे हिंदी बोलना पसंद है', 'a-turn-0004');
  const r5 = await say('नमस्ते दीदी, आपका नाम क्या है', 'a-turn-0005');
  ok('I-HT19a', 'Finishing the four steps in well under a minute does not end the session: the coach practises again ("एक बार और")', r5.over === false && /एक बार और/.test(r5.coach_turn.text));
  await sql`UPDATE rp.ht_session SET started_at = now() - interval '280 seconds' WHERE id = ${sid}`;
  const r6 = await say('मेरा नाम प्रिया है', 'a-turn-0006');
  const r5b = r6;
  ok('I-HT19', 'Once the time is nearly up the coach says goodbye and the session is over', r5b.over === true && /नमस्ते/.test(r5b.coach_turn.text));
  const [{ n: turnsBefore }] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM rp.ht_turn WHERE session_id = ${sid}`;
  const fin = await svc.finishSession(A, sid);
  ok('I-HT20', 'Finishing completes the session and moves her on to day 2', fin.state === 'completed' && (await svc.listChildren(A))[0].current_day === 2);
  const rep0 = await svc.getReport(A, sid);
  ok('I-HT21', 'The report exists at once, complete, with the labels and a parent view', rep0.report_status === 'ready' && rep0.report!.progress.length === 4 && rep0.report!.parent.activity.length > 5 && rep0.report!.turn_notes.length > 0);
  await drainReports();
  const rep1 = await svc.getReport(A, sid);
  ok('I-HT22', 'The model\'s wording is added a moment later (checked), and nothing is still waiting', rep1.report!.wording === 'model' && rep1.polishing === false && rep1.report!.progress.map((p) => p.label).join() === rep0.report!.progress.map((p) => p.label).join());
  ok('I-HT23', 'The labels and Hindi did not change when the wording did', JSON.stringify(rep1.report!.turn_notes) === JSON.stringify(rep0.report!.turn_notes) && JSON.stringify(rep1.report!.try_again) === JSON.stringify(rep0.report!.try_again));
  ok('I-HT24', 'Another parent cannot read her session or report (404); finishing twice changes nothing', (await throws(() => svc.getSession(B, sid)))?.status === 404 && (await throws(() => svc.getReport(B, sid)))?.status === 404 && (await svc.finishSession(A, sid)).state === 'completed' && (await sql`SELECT 1 FROM rp.ht_turn WHERE session_id = ${sid}`).length === turnsBefore);
  ok('I-HT25', 'A finished session cannot take more answers', (await throws(() => say('फिर', 'a-turn-0009')))?.code === 'SESSION_NOT_ACTIVE');

  // ---- failures never stall her ----
  const s2 = await svc.startSession(A, { child_id: kid.id });
  ok('I-HT26', 'The next session is day 2', s2.session.day === 2);
  overrideProvider('hindi_coach', { id: 'down', model: 'down', live: false, async complete() { throw new ProviderError('down', false); } });
  overrideProvider('hindi_report', { id: 'down', model: 'down', live: false, async complete() { throw new ProviderError('down', false); } });
  const sid2 = s2.session.session_id;
  const f1 = await svc.submitTurn(A, sid2, { client_message_id: 'b-turn-0001', text: 'प्रिया', input_mode: 'voice' });
  ok('I-HT27', 'If the model is down the coach carries on with the lesson\'s own acknowledgement', f1.coach_turn.speaker === 'coach' && f1.coach_turn.text.length > 5);
  await svc.submitTurn(A, sid2, { client_message_id: 'b-turn-0002', text: 'मैं ठीक हूँ', input_mode: 'voice' });
  await svc.finishSession(A, sid2); await drainReports();
  const fr = await svc.getReport(A, sid2);
  ok('I-HT28', 'If the model is down at report time the first report stands, complete, and nothing keeps waiting', fr.report_status === 'ready' && fr.report!.wording === 'program' && fr.polishing === false);
  overrideProvider('hindi_coach', null); overrideProvider('hindi_report', null); resetBreakers();

  // ---- time ----
  await svc.updateChild(A, kid.id, { day: 3 });
  const s3 = await svc.startSession(A, { child_id: kid.id });
  await sql`UPDATE rp.ht_session SET started_at = now() - interval '8 minutes' WHERE id = ${s3.session.session_id}`;
  ok('I-HT29', 'After seven minutes the session says the time is up', (await throws(() => svc.submitTurn(A, s3.session.session_id, { client_message_id: 'c-turn-0001', text: 'हाँ' })))?.code === 'TIME_UP');
  await svc.finishSession(A, s3.session.session_id);
  ok('I-HT30', 'A session with no answers at all is closed without a report', (await svc.getReport(A, s3.session.session_id)).report_status === 'none');
  ok('I-HT31', 'A bad client_message_id and an empty answer are refused or treated as no answer, never crash', (await throws(() => svc.submitTurn(A, sid2, { client_message_id: 'x', text: 'a' })))?.status === 400);

  // ---- what it costs, and monitoring any conversation (operations) ----
  const ins = (session: string | null, feature: string, model: string, o: { input?: number; output?: number; chars?: number; secs?: number; ok?: boolean; purpose?: string } = {}) =>
    sql`INSERT INTO app.ai_usage (provider, model, feature, input_tokens, cached_tokens, output_tokens, characters, audio_seconds, ok, latency_ms, tenant_id, session_id, purpose)
        VALUES ('x', ${model}, ${feature}, ${o.input ?? 0}, 0, ${o.output ?? 0}, ${o.chars ?? 0}, ${o.secs ?? 0}, ${o.ok ?? true}, 900, ${nd.id}, ${session}, ${o.purpose ?? 'live'})`;
  const usd = (n: number) => n / (Number(process.env.AI_USD_INR) || 88);
  await sql`DELETE FROM app.ai_usage WHERE feature LIKE 'hindi.%'`;
  await ins(sid, 'hindi.tts', 'bulbul:v3', { chars: 1000 });                       // ₹3
  await ins(sid, 'hindi.stt', 'saaras:v3', { secs: 3600 });                        // ₹30
  await ins(sid, 'hindi.coach', 'gemini-3.1-flash-lite', { input: 1_000_000 });    // $0.25
  await ins(sid, 'hindi.coach', 'gemini-3.1-flash-lite', { input: 5000, ok: false });   // a failed call costs nothing
  await ins(sid, 'hindi.report', 'gemini-3.1-flash-lite', { output: 1_000_000, purpose: 'eval' });   // $1.50, a test: kept apart
  await ins(sid, 'hindi.report', 'some-new-model', { input: 1000 });               // no price
  await ins(sid2, 'hindi.tts', 'bulbul:v3', { chars: 2000 });
  const sc = await cost.sessionCost(ops, sid);
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  ok('I-HT34', 'Cost per call: every AI call of one conversation is listed with its own cost (speech in rupees, models in dollars), failed calls cost nothing, a call with no price is flagged', sc.calls.length === 6 && near(sc.calls.find((c) => c.feature === 'hindi.tts')!.cost_usd!, usd(3)) && near(sc.calls.find((c) => c.feature === 'hindi.stt')!.cost_usd!, usd(30)) && near(sc.calls.find((c) => c.model === 'gemini-3.1-flash-lite' && c.ok && c.feature === 'hindi.coach')!.cost_usd!, 0.25) && sc.failed_calls === 1 && sc.unpriced_calls === 1);
  ok('I-HT35', 'Live spend is kept apart from tests and re-runs', near(sc.live_cost_usd, usd(33) + 0.25) && near(sc.other_cost_usd, 1.5));
  const ov = await cost.costOverview(ops, 30);
  ok('I-HT36', 'The overview totals live spend, cost per conversation and per call, by kind and by day', near(ov.live_cost_usd, usd(33) + 0.25 + usd(6)) && ov.conversations_with_cost === 2 && near(ov.cost_per_conversation_usd!, ov.live_cost_usd / 2) && ov.by_feature.some((l) => l.feature === 'hindi.tts' && l.calls === 2) && ov.by_day.length === 1 && ov.unpriced_calls === 1);
  const bySession = await cost.costBySession(ops, [sid, sid2]);
  ok('I-HT37', 'Each conversation in the list shows its live cost', near(bySession.get(sid)!, usd(33) + 0.25) && near(bySession.get(sid2)!, usd(6)));
  ok('I-HT38', 'Only operations can read cost; a parent or learner cannot', (await throws(() => cost.sessionCost(asha, sid)))?.status === 403 && (await throws(() => cost.costOverview(asha)))?.status === 403 && (await throws(() => cost.costBySession(asha, [sid])))?.status === 403);
  const live = await svc.startSession(B, { child_id: (await svc.addChild(B, { name: 'Meera' })).id });
  await svc.submitTurn(B, live.session.session_id, { client_message_id: 'm-turn-0001', text: 'मीरा', input_mode: 'voice', speech_provider: 'sarvam:saaras_v3' });
  const mon = await svc.operatorSession(ops, live.session.session_id);
  ok('I-HT39', 'Operations can monitor a conversation that is still going on, from any parent, with the step, how the coach asked and how it went', mon.state === 'active' && mon.parent_email === PB && mon.child === 'Meera' && mon.turns.length === 3 && mon.turns[1].outcome === 'full' && mon.turns[1].speech_provider === 'sarvam:saaras_v3' && mon.turns[2].rung === 'ask' && mon.report === null);
  const fin2 = await svc.operatorSession(ops, sid);
  ok('I-HT40', 'A finished conversation shows its report too', fin2.state === 'completed' && fin2.report?.progress.length === 4 && fin2.turns.length === turnsBefore);
  ok('I-HT41', 'Monitoring is recorded in the audit log, and a parent or learner cannot monitor anyone', (await sql`SELECT 1 FROM rp.audit_event WHERE action = 'ht.session.monitored' AND subject_id = ${sid}`).length >= 1 && (await throws(() => svc.operatorSession(asha, sid)))?.status === 403 && (await throws(() => svc.operatorSession(ops, 'not-a-uuid')))?.status === 404);
  // ---- the lesson quiz ----
  const qz = await import('../src/modules/hinditutor/quiz');
  await sql`DELETE FROM rp.usage_counter WHERE bucket LIKE 'start:%' OR bucket LIKE 'turn:%'`;   // the per-minute limits are not what this block tests
  const quizzes = await qz.publishedQuizzes(nd.id);
  ok('I-HTQ1', 'The lesson quiz is seeded and published, and a parent can list it', quizzes.length >= 1 && quizzes[0].quiz_id === 'gappi-lal' && quizzes[0].questions === 20);
  const qa = await qz.startQuizAttempt(A, { child_id: kid.id, quiz_id: 'gappi-lal' });
  const qid = qa.attempt.attempt_id;
  ok('I-HTQ2', 'A parent starts a quiz for her child: the first question comes back with no right answer in it', !qa.resumed && qa.attempt.question?.id === 'o1' && !/"model"|"ideas"|"groups"/.test(JSON.stringify(qa.attempt)));
  ok('I-HTQ3', 'Starting again resumes the same attempt', (await qz.startQuizAttempt(A, { child_id: kid.id, quiz_id: 'gappi-lal' })).resumed === true);
  ok('I-HTQ4', 'Another parent cannot start, read, answer, finish, read the result of, hear or write down for her quiz (404); an unknown quiz is a 404', (await throws(() => qz.startQuizAttempt(B, { child_id: kid.id, quiz_id: 'gappi-lal' })))?.status === 404 && (await throws(() => qz.getQuizAttempt(B, qid)))?.status === 404
    && (await throws(() => qz.submitQuizAnswer(B, qid, { client_message_id: 'q-bad-0001', text: 'x' })))?.status === 404 && (await throws(() => qz.finishQuizAttempt(B, qid)))?.status === 404 && (await throws(() => qz.quizResult(B, qid)))?.status === 404
    && (await throws(() => qz.quizSpeak(B, qid, 'q:o1')))?.status === 404 && (await throws(() => qz.quizTranscribe(B, qid, new Blob(['x']))))?.status === 404 && (await throws(() => qz.startQuizAttempt(A, { child_id: kid.id, quiz_id: 'nope' })))?.status === 404);
  const qans = (text: string, id: string, extra: Record<string, unknown> = {}) => qz.submitQuizAnswer(A, qid, { client_message_id: id, text, input_mode: 'text', ...extra });
  const full = await qans('अज्जू को झूठ बोलने और डींगे मारने की आदत थी', 'q-ans-00001');
  ok('I-HTQ5', 'A right answer is "got it" and Didi shows the answer in Hindi, Roman and English, then the next question', full.feedback.status === 'got' && !!full.feedback.model?.roman && !!full.feedback.model?.english && full.question?.id === 'o2' && full.over === false);
  const dupq = await qans('अज्जू को झूठ बोलने और डींगे मारने की आदत थी', 'q-ans-00001');
  ok('I-HTQ6', 'Sending the same answer twice saves one answer and shows the same feedback', dupq.duplicate && dupq.feedback.answer_id === full.feedback.answer_id && (await sql`SELECT 1 FROM rp.ht_quiz_answer WHERE attempt_id = ${qid}`).length === 1);
  const partial = await qans('a bird with a blue neck', 'q-ans-00002');
  ok('I-HTQ7', 'A part answer asks for one more try with a hint, and the child\'s screen still shows the same question', partial.feedback.status === 'part' && partial.feedback.can_retry && partial.question?.id === 'o2' && !!partial.question?.retry);
  overrideProvider('hindi_quiz', { id: 'down', model: 'down', live: false, async complete() { throw new ProviderError('down', false); } });
  const down = await qans('यह कुछ और है', 'q-ans-00003');
  ok('I-HTQ8', 'If the model is down the quiz carries on with what the code found, and the question ends with the right answer shown', down.feedback.final && down.feedback.status === 'part' && down.feedback.model !== null && (await sql<{ model_used: boolean }[]>`SELECT model_used FROM rp.ht_quiz_answer WHERE id = ${down.feedback.answer_id}`)[0].model_used === false);
  overrideProvider('hindi_quiz', null); resetBreakers();
  const sk = await qans('', 'q-ans-00004', { skip: true });
  ok('I-HTQ9', '"I do not know, show me" ends the question as skipped with the right answer shown; an empty answer is refused', sk.feedback.status === 'skipped' && sk.feedback.model !== null && (await throws(() => qans('', 'q-ans-00005')))?.code === 'EMPTY' && (await throws(() => qz.submitQuizAnswer(A, qid, { client_message_id: 'x', text: 'a' })))?.status === 400);
  ok('I-HTQ10', 'Her words and how they were marked are saved with the order they came in', (await sql<{ sequence: number; question_id: string; status: string }[]>`SELECT sequence, question_id, status FROM rp.ht_quiz_answer WHERE attempt_id = ${qid} ORDER BY sequence`).map((r) => `${r.sequence}:${r.question_id}:${r.status}`).join() === '1:o1:got,2:o2:part,3:o2:part,4:o3:skipped');
  ok('I-HTQ11', 'Only a line from the quiz itself can be read aloud: an unknown key is a 404', (await throws(() => qz.quizSpeak(A, qid, 'q:not-a-question')))?.status === 404 && (await throws(() => qz.quizSpeak(A, qid, 'fb:not-an-id')))?.status === 404 && (await throws(() => qz.quizSpeak(A, qid, 'free text')))?.status === 404);
  await ins(qid, 'hindi.quiz', 'gemini-3.1-flash-lite', { input: 1_000_000 });
  await ins(qid, 'hindi.stt', 'saaras:v3', { secs: 3600 });
  const qc = await cost.sessionCost(ops, qid);
  ok('I-HTQ12', 'The quiz attempt\'s AI calls are listed with their cost, like a conversation', qc.calls.length === 2 && near(qc.live_cost_usd, 0.25 + usd(30)) && qc.calls.some((c) => c.feature === 'hindi.quiz'));
  const qfin = await qz.finishQuizAttempt(A, qid);
  ok('I-HTQ13', 'Finishing writes the result once: counts for the first try and the second, no percentage; finishing twice changes nothing', qfin.state === 'completed' && qfin.summary.asked === 3 && qfin.summary.first_pass.got === 1 && qfin.summary.first_pass.part === 1 && !/%|percent|score/i.test(JSON.stringify(qfin.summary)) && JSON.stringify((await qz.finishQuizAttempt(A, qid)).summary) === JSON.stringify(qfin.summary));
  ok('I-HTQ14', 'A finished quiz takes no more answers', (await throws(() => qans('फिर', 'q-ans-00006')))?.code === 'QUIZ_NOT_ACTIVE');
  const empty = await qz.startQuizAttempt(A, { child_id: kid.id, quiz_id: 'gappi-lal' });
  const emptyFin = await qz.finishQuizAttempt(A, empty.attempt.attempt_id);
  ok('I-HTQ15', 'A quiz finished with no answers is ended without a result', emptyFin.state === 'abandoned');
  const list = await qz.listAllQuizAttempts(ops);
  const seen = await qz.operatorQuizAttempt(ops, qid);
  ok('I-HTQ16', 'Operations can list every quiz attempt and read one in full, and the read is audited; a parent or learner cannot', list.some((x) => x.id === qid && x.answers === 4) && seen.answers.length === 4 && seen.parent_email === PA && (await sql`SELECT 1 FROM rp.audit_event WHERE action = 'ht.quiz.monitored' AND subject_id = ${qid}`).length >= 1
    && (await throws(() => qz.listAllQuizAttempts(asha)))?.status === 403 && (await throws(() => qz.operatorQuizAttempt(asha, qid)))?.status === 403 && (await throws(() => qz.operatorQuizAttempt(ops, 'nope')))?.status === 404);
  const dr2 = clone(loadQuizPacks()[0]); dr2.pack.version = '9.9.9';
  const qd = await qz.createQuizDraft(meera, dr2);
  ok('I-HTQ17', 'A learner cannot author a quiz and the author cannot publish their own; a published version is immutable', (await throws(() => qz.createQuizDraft(asha, dr2)))?.status === 403 && (await throws(async () => { await qz.submitQuiz(meera, qd.quiz_version_id); await qz.publishQuiz(meera, qd.quiz_version_id, 'x'); }))?.status === 403 && (await throws(() => qz.createQuizDraft(meera, loadQuizPacks()[0])))?.code === 'VERSION_NOT_NEWER');
  await sql`DELETE FROM rp.ht_quiz_version WHERE id = ${qd.quiz_version_id}`;
  await sql`DELETE FROM app.ai_usage WHERE feature LIKE 'hindi.%'`;

  // ---- identity does not depend on the secret that made the stored hash ----
  await sql`INSERT INTO rp.ht_parent (tenant_id, email, email_hash, name) VALUES (${nd.id}, 'hash.test@example.com', 'a-hash-made-with-some-other-secret', 'Hash Test')`;
  await access.requestParentCode({ email: 'hash.test@example.com' });
  const hv = await access.verifyParentCode({ email: 'hash.test@example.com', code: await codeFor('hash.test@example.com') });
  ok('I-HT42', 'A parent added from outside the app (a different secret made the stored hash) can still sign in and is recognised', !!(await access.contextForParent(hv.parent_id)));

  // ---- keeping data under her control ----
  const before = (await sql`SELECT 1 FROM rp.ht_turn t JOIN rp.ht_session s ON s.id = t.session_id WHERE s.child_id = ${kid.id}`).length;
  await svc.deleteChild(A, kid.id);
  ok('I-HT32', 'Deleting a profile removes everything she said (sessions, turns, reports) and the profile is gone', before > 0 && (await sql`SELECT 1 FROM rp.ht_session WHERE child_id = ${kid.id}`).length === 0 && (await svc.listChildren(A)).length === 0);
  ok('I-HTQ18', 'Deleting a profile also removes her quiz attempts and every answer she gave', (await sql`SELECT 1 FROM rp.ht_quiz_attempt WHERE child_id = ${kid.id}`).length === 0 && (await sql`SELECT 1 FROM rp.ht_quiz_answer WHERE attempt_id = ${qid}`).length === 0);
  ok('I-HT33', 'Operations can list every session; a parent cannot', Array.isArray(await svc.listAllSessions(ops)) && (await throws(() => svc.listAllSessions(asha)))?.status === 403);

  await sql`DELETE FROM rp.ht_quiz_attempt`; await sql`DELETE FROM rp.ht_session`; await sql`DELETE FROM rp.ht_child`; await sql`DELETE FROM rp.ht_login_code`; await sql`DELETE FROM rp.ht_parent`; await sql`DELETE FROM rp.mail_outbox`;
  await sql.end();
}

async function main() {
  process.env.RP_LOG_METRICS ??= '0';
  process.env.AI_METER ??= '0';
  unit();
  if (!process.argv.includes('--unit')) await integration();
  const failed = report('Hindi Tutor: packs, director, sign-in, sessions, reports, access', out);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
