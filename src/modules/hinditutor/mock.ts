/**
 * The offline model for the Hindi Tutor: deterministic and clearly not a language model. It lets the whole pipeline (validation,
 * fallbacks, reports) run in tests without credentials. Its wording says nothing about a live model's.
 */
export function mockHindiCoach(d: { child_json: { name: string }; answer_json: { text: string } }): string {
  return JSON.stringify({ hindi: 'वाह! बहुत अच्छा।', roman: 'Waah! Bahut achchha.', english: `Wow! Very good, ${d.child_json.name}.` });
}

export function mockHindiReport(d: { draft_json: { did_well: { text: string }[]; next_issue: string; parent_summary: string } }): string {
  return JSON.stringify({ did_well: d.draft_json.did_well.map((x) => ({ text: x.text })), next_issue: d.draft_json.next_issue, parent_summary: d.draft_json.parent_summary });
}

/**
 * The offline grader: deterministic and looser than the code pass (an idea counts if any one of its example words is in the answer),
 * so tests can see the model add something the strict code pass missed. It says nothing about a live model's judgement.
 */
export function mockHindiQuiz(d: { answer_json: { text: string }; ideas_json: { id: string; words: string[] }[] }): string {
  const t = d.answer_json.text.toLowerCase();
  return JSON.stringify({ covered: d.ideas_json.filter((i) => i.words.some((w) => w && t.includes(w.toLowerCase()))).map((i) => i.id) });
}
