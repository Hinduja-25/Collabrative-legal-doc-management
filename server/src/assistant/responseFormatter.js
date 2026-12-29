// Every answer of the assistant is made here, from database values. The AI
// service never writes any of these words.
export const TYPES = [
  'text', 'document_results', 'case_results', 'client_results', 'member_results', 'review_results', 'version_results',
  'branch_results', 'activity_results', 'navigation', 'feature_guide', 'clarification', 'empty_results', 'error',
];

export function reply(type, message, { results = [], actions = [], ...rest } = {}) {
  return { type, message, results, actions, ...rest };
}

/** Thrown by a lookup to end the tool early with an answer (a question, "not found"). */
export class Answer extends Error {
  constructor(value) {
    super('assistant answer');
    this.reply = value;
  }
}

// Buttons: `run` asks the assistant again with a fixed tool, `go` opens a page.
export const runButton = (label, tool, args = {}) => ({ label, run: { tool, args } });
export const goButton = (label, page, ids = {}) => ({ label, go: { page, ...ids } });

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const draftName = (name) => (name === 'main' ? 'Main draft' : name);
export const ROLE_LABEL = { partner: 'Partner', editor: 'Editor', invited_reviewer: 'Invited reviewer' };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// tz: minutes as in Date.getTimezoneOffset(). Shifted so the UTC parts are the reader's local time.
export const localTime = (d, tz) => new Date(new Date(d).getTime() - tz * 60_000);

export function fmtDay(d, tz) {
  const l = localTime(d, tz);
  return `${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]} ${l.getUTCFullYear()}`;
}
export function fmtMoment(d, tz) {
  return `${fmtDay(d, tz)}, ${localTime(d, tz).toISOString().slice(11, 16)}`;
}

const DAY = 86_400_000;
export const RANGES = {
  today: 'today', yesterday: 'yesterday', this_week: 'this week', last_week: 'last week', this_month: 'this month', last_month: 'last month',
  last_7_days: 'in the last 7 days', last_30_days: 'in the last 30 days',
};
/** [from, to) of a named range in the reader's time zone. Weeks start on Monday. */
export function dateRange(name, tz, now = Date.now()) {
  const l = localTime(now, tz);
  const [y, m, d] = [l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()];
  const today = Date.UTC(y, m, d);
  const monday = today - ((l.getUTCDay() + 6) % 7) * DAY;
  const [from, to] = {
    today: [today, today + DAY],
    yesterday: [today - DAY, today],
    this_week: [monday, monday + 7 * DAY],
    last_week: [monday - 7 * DAY, monday],
    this_month: [Date.UTC(y, m, 1), Date.UTC(y, m + 1, 1)],
    last_month: [Date.UTC(y, m - 1, 1), Date.UTC(y, m, 1)],
    last_7_days: [today - 6 * DAY, today + DAY],
    last_30_days: [today - 29 * DAY, today + DAY],
  }[name];
  return [new Date(from + tz * 60_000), new Date(to + tz * 60_000)];
}
