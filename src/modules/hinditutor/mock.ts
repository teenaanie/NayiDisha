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
