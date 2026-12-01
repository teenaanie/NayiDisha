/**
 * One CSV cell. Text that a spreadsheet would run as a formula (it starts with = + - @, a tab or a carriage return)
 * is prefixed with an apostrophe, because names come from learners. Numbers and booleans are written as they are,
 * so a negative difference stays a number.
 */
export function csvCell(v: string | number | boolean | null): string {
  if (v === null) return '';
  if (typeof v !== 'string') return String(v);
  const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}
