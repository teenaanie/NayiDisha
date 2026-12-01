/**
 * Private details removed before a learner's words go to the AI provider (the AI Coach's own production
 * checklist asks for this). What is stored, and what the learner and their manager read, is never changed.
 *
 * It removes email addresses and phone or ID numbers (nine or more digits, with spaces or dashes allowed). It cannot
 * find names, addresses or numbers spoken as words, so the pre-brief still tells learners not to share them.
 */
export function redactForProvider(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/(?<!\d)(?:\+?\d[ -]?){9,}\d(?!\d)/g, '[number]');
}
