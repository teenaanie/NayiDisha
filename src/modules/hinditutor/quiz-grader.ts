/**
 * The model's part in the quiz: given the key ideas the code pass did not find, say which ones the answer supports. Its answer is
 * checked (a list of ids that exist in this question) and can only ADD to what the code found; any failure returns null and the
 * code result stands, so a quiz never stalls on the model.
 */
import { createHash } from 'node:crypto';
import { completeWithRetry } from '../roleplay/providers';
import { QUIZ_PROMPT, QUIZ_PROMPT_ID } from './prompts';
import type { OpenQuestion } from './quiz-pack';

export const QUIZ_PROMPT_VERSION = `${QUIZ_PROMPT_ID}@${createHash('sha256').update(QUIZ_PROMPT).digest('hex').slice(0, 12)}`;
const SCHEMA = { type: 'object', properties: { covered: { type: 'array', items: { type: 'string' } } }, required: ['covered'], additionalProperties: false };

/** The ids a model reply names, if it is a list of ids that all exist in the question; otherwise null. */
export function validCovered(raw: unknown, q: OpenQuestion): string[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const list = (raw as { covered?: unknown }).covered;
  if (!Array.isArray(list) || list.length > q.ideas.length) return null;
  const known = new Set(q.ideas.map((d) => d.id));
  if (!list.every((x) => typeof x === 'string' && known.has(x))) return null;
  return [...new Set(list as string[])];
}

export async function modelCovered(args: { question: OpenQuestion; text: string; tenantId: string; attemptId: string }): Promise<string[] | null> {
  const q = args.question;
  try {
    const res = await completeWithRetry({
      task: 'hindi_quiz', template: QUIZ_PROMPT,
      data: {
        question_json: { hindi: q.ask.hindi, english: q.ask.english, right_answer_english: q.model.english },
        ideas_json: q.ideas.map((d) => ({ id: d.id, meaning: d.say.english, hindi: d.say.hindi, words: d.groups.flat().slice(0, 24) })),
        answer_json: { text: args.text.slice(0, 400) },
      },
      schema: SCHEMA, temperature: 0, maxTokens: 200,
      correlation: { tenant_id: args.tenantId, session_id: args.attemptId, job: 'hindi_quiz', prompt_version: QUIZ_PROMPT_VERSION },
    });
    let parsed: unknown = null; try { parsed = JSON.parse(res.text); } catch { /* null below */ }
    return validCovered(parsed, q);
  } catch { return null; }
}
