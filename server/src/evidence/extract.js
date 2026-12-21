// Finds the review-table details in document text by code (no AI):
//   effective_date  — a date in a sentence about the effective/start date
//   liability_cap   — an INR amount in a sentence about liability
//   notice_period   — a number of days in a sentence about notice
// Each value keeps the exact sentence it came from. A sentence that says a
// detail is missing / not agreed becomes an "unknown" finding — never 0.
import { FINDING_FIELDS as F } from '@legal-ws/shared';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = '(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)';
const DATE_RES = [
  new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\.?,?\\s+(\\d{4})\\b`, 'gi'), // 15 June 2027
  new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'), // June 15, 2027
  /\b(\d{4})-(\d{2})-(\d{2})\b/g, // 2027-06-15
];
const AMOUNT_RE = /(?:INR|Rs\.?|₹)\s?(\d[\d,]*(?:\.\d+)?)\s*(lakh|lakhs|crore|crores|million)?/gi;
const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, ninety: 90,
};
const DAYS_RE = new RegExp(`\\b(\\d{1,3}|${Object.keys(NUMBER_WORDS).join('|')})\\s*(?:\\(\\d{1,3}\\)\\s*)?(?:calendar\\s+|business\\s+|working\\s+|clear\\s+)?days?\\b`, 'gi');

const KEYWORDS = {
  [F.EFFECTIVE_DATE]: /effective date|takes? effect|commencement date|with effect from|start date/i,
  [F.LIABILITY_CAP]: /liabilit/i,
  [F.NOTICE_PERIOD]: /notice|सूचना/i,
};
// "No notice period has been agreed", "missing notice period", "notice period ... not decided"
const MISSING = {
  [F.EFFECTIVE_DATE]: [/\b(no|missing|without|absent)\s+(\w+\s+){0,1}effective date/i, /effective date[^,.;]{0,30}?\b(not (yet )?(been )?(agreed|confirmed|decided|fixed)|undecided|unknown|tbc)\b/i],
  [F.LIABILITY_CAP]: [/\b(no|missing|without|absent)\s+(\w+\s+){0,1}liability cap/i, /liability cap[^,.;]{0,30}?\b(not (yet )?(been )?(agreed|confirmed|decided|fixed)|undecided|unknown|tbc)\b/i],
  [F.NOTICE_PERIOD]: [
    /\b(no|missing|without|absent)\s+(\w+[\s-]+){0,1}notice/i,
    /notice period[^,.;]{0,30}?\b(not (yet )?(been )?(agreed|confirmed|decided|fixed)|undecided|unknown|tbc)\b/i,
    /सूचना की अवधि[^।]*तय नहीं/,
  ],
};
const PROPOSED = /propos|request|suggest|\bchang(?:e|es|ing)\b[^.;]*\bto\b/i;

export function splitSentences(text) {
  return text.split(/(?<=[.!?।])\s+/).map((s) => s.trim()).filter(Boolean);
}

const pad = (n) => String(n).padStart(2, '0');
function normDate(m, re) {
  let d;
  let mo;
  let y;
  if (re === 0) [d, mo, y] = [m[1], m[2], m[3]];
  else if (re === 1) [mo, d, y] = [m[1], m[2], m[3]];
  else return `${m[1]}-${m[2]}-${m[3]}`;
  const idx = MONTHS.findIndex((x) => x.startsWith(mo.toLowerCase().slice(0, 3)));
  if (idx === -1) return null;
  return `${y}-${pad(idx + 1)}-${pad(Number(d))}`;
}

export function displayDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${y}`;
}

function normAmount(num, unit) {
  let v = Number(num.replace(/,/g, ''));
  if (!Number.isFinite(v)) return null;
  const u = (unit || '').toLowerCase();
  if (u.startsWith('lakh')) v *= 1e5;
  else if (u.startsWith('crore')) v *= 1e7;
  else if (u === 'million') v *= 1e6;
  return String(Math.round(v));
}

export const displayAmount = (norm) => `INR ${Number(norm).toLocaleString('en-US')}`;

function findValues(field, clause) {
  const out = [];
  if (field === F.EFFECTIVE_DATE) {
    DATE_RES.forEach((re, i) => {
      for (const m of clause.matchAll(re)) {
        const norm = normDate(m, i);
        if (norm) out.push({ valueText: m[0], valueNorm: norm, at: m.index });
      }
    });
  } else if (field === F.LIABILITY_CAP) {
    for (const m of clause.matchAll(AMOUNT_RE)) {
      const norm = normAmount(m[1], m[2]);
      if (norm) out.push({ valueText: m[0].trim(), valueNorm: norm, at: m.index });
    }
  } else if (field === F.NOTICE_PERIOD) {
    for (const m of clause.matchAll(DAYS_RE)) {
      const raw = m[1].toLowerCase();
      const n = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
      if (n > 0) out.push({ valueText: m[0], valueNorm: String(n), at: m.index });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Parses a lawyer's typed value for a field. Returns { valueNorm, valueText } or null. */
export function parseValue(field, text) {
  const t = text.trim();
  if (field === F.LIABILITY_CAP && /^\d[\d,]*$/.test(t)) return { valueNorm: normAmount(t), valueText: displayAmount(normAmount(t)) };
  if (field === F.NOTICE_PERIOD && /^\d{1,3}$/.test(t)) return Number(t) > 0 ? { valueNorm: t, valueText: `${t} days` } : null;
  const found = findValues(field, t);
  if (!found.length) return null;
  const v = found[0];
  const valueText = field === F.EFFECTIVE_DATE ? displayDate(v.valueNorm) : field === F.LIABILITY_CAP ? displayAmount(v.valueNorm) : `${v.valueNorm} days`;
  return { valueNorm: v.valueNorm, valueText };
}

/**
 * @param paragraphs [{ idx?, blockId?, kind|type, text }] in document order
 * @returns findings [{ field, kind: 'document'|'unknown', valueText, valueNorm, proposed, sentence, location, idx?, blockId? }]
 */
export function extractFindings(paragraphs) {
  const out = [];
  let heading = null;
  for (const p of paragraphs) {
    const t = p.kind || p.type;
    const isHeading = t === 'heading' || t === 'title';
    if (isHeading) {
      heading = p.text.trim();
      // A heading alone ("Notice period") is not a statement of a value.
      continue;
    }
    for (const sentence of splitSentences(p.text)) {
      for (const field of Object.values(F)) {
        if (!KEYWORDS[field].test(sentence)) continue;
        const clauses = sentence.split(/;\s+/);
        let any = false;
        for (const clause of clauses) {
          for (const v of findValues(field, clause)) {
            any = true;
            out.push({
              field, kind: 'document', valueText: v.valueText, valueNorm: v.valueNorm,
              proposed: PROPOSED.test(clause) || PROPOSED.test(heading || ''),
              sentence, location: heading, idx: p.idx, blockId: p.blockId,
            });
          }
        }
        if (!any && MISSING[field].some((re) => re.test(sentence))) {
          out.push({ field, kind: 'unknown', valueText: null, valueNorm: null, proposed: false, sentence, location: heading, idx: p.idx, blockId: p.blockId });
        }
      }
    }
  }
  return out;
}
