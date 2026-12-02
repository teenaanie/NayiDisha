/**
 * The coach's wording. The teaching lines come from the pack; the model only reacts to what she said in one short line, and its
 * output is checked: Devanagari, short, no question, no grammar words. Anything else, or any model failure, falls back to the
 * pack's own acknowledgements, so a session never stalls for the model.
 */
import { completeWithRetry } from '../roleplay/providers';
import { COACH_PROMPT, COACH_PROMPT_ID } from './prompts';
import type { DayPack, Trio } from './pack';
import { wordCount } from './text';
import { createHash } from 'node:crypto';

export const COACH_PROMPT_VERSION = `${COACH_PROMPT_ID}@${createHash('sha256').update(COACH_PROMPT).digest('hex').slice(0, 12)}`;
export const ENGINE_VERSION = 'hindi-tutor-1.0.0';

const DEVANAGARI = /[ऀ-ॿ]/;
const GRAMMAR = /\b(verb|noun|tense|grammar|pronoun|adjective|gender|plural|singular|conjugat|syntax)\b/i;
const COACH_SCHEMA = { type: 'object', properties: { hindi: { type: 'string' }, roman: { type: 'string' }, english: { type: 'string' } }, required: ['hindi', 'roman', 'english'], additionalProperties: false };

export function validAck(raw: unknown): Trio | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const { hindi, roman, english } = o;
  if (typeof hindi !== 'string' || typeof roman !== 'string' || typeof english !== 'string') return null;
  const h = hindi.trim(), r = roman.trim(), e = english.trim();
  if (!DEVANAGARI.test(h) || !r || !e) return null;
  if (wordCount(h) > 14 || wordCount(r) > 20 || wordCount(e) > 24) return null;
  if (/[?？]/.test(h + r + e)) return null;
  if (GRAMMAR.test(e) || GRAMMAR.test(r)) return null;
  return { hindi: h, roman: r, english: e };
}

export const packAck = (pack: DayPack, version: number): Trio => pack.acks[version % pack.acks.length];

export async function acknowledge(args: { pack: DayPack; name: string; interests: string | null; answerText: string; outcome: string; version: number; tenantId: string; sessionId: string; useModel: boolean }): Promise<{ ack: Trio; origin: 'model' | 'pack' }> {
  const fallback = { ack: packAck(args.pack, args.version), origin: 'pack' as const };
  if (!args.useModel) return fallback;
  try {
    const res = await completeWithRetry({
      task: 'hindi_coach', template: COACH_PROMPT,
      data: {
        persona_json: args.pack.persona.name,
        child_json: { name: args.name, interests: args.interests ?? '' },
        answer_json: { text: args.answerText.slice(0, 300), outcome: args.outcome },
        lesson_json: { title: args.pack.pack.title, situation: args.pack.pack.situation },
        rules_json: { style: args.pack.persona.style, guardrails: args.pack.guardrails },
      },
      schema: COACH_SCHEMA, temperature: 0.4, maxTokens: 300,
      correlation: { tenant_id: args.tenantId, session_id: args.sessionId, job: 'hindi_coach', prompt_version: COACH_PROMPT_VERSION },
    });
    let parsed: unknown = null; try { parsed = JSON.parse(res.text); } catch { /* fallback below */ }
    const ack = validAck(parsed);
    return ack ? { ack, origin: 'model' } : fallback;
  } catch { return fallback; }
}
