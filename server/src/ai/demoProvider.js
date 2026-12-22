// Demo AI service ("demo-local"): prepared replies, no model and no API key.
//
// It only SIMULATES the AI output. Everything that decides whether a reply may
// change a draft (permissions, versions, attempts, cancellation, duplicates)
// lives in aiService.js and works the same for any service.
//
// Reply text:
//   1. the prepared reply from sample_data/ai_cases.json ("example"), when the
//      selection is exactly that example sentence;
//   2. otherwise a few generic plain-English rewrites ("shall not exceed" ->
//      "is limited to", ...). Numbers and amounts are never changed;
//   3. if nothing would change, the reply says so (nothing to accept).
//
// Delivery behaviour (chosen per request in the UI, named after ai_cases.json):
//   auto  — progress 10/40/70, then the reply arrives
//   hold  — progress stops at 90% "waiting for the service" until someone
//           presses "Deliver reply (demo)"; any attempt, any number of times
//   twice — like auto, but the same reply arrives two times
//   fail  — the first attempt returns an error; a retry works
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export const DEMO_SERVICE = 'demo-local';

/** Services the app knows. Whether they may receive case data is AI_ALLOWED_SERVICES. */
export const KNOWN_SERVICES = {
  [DEMO_SERVICE]: { label: 'Demo AI (prepared replies, runs inside this server)' },
  'external-api': { label: 'External AI API (example; not connected in this prototype)' },
};

export const SCENARIOS = {
  NORMAL: { delivery: 'auto', label: 'Normal — reply after a few seconds' },
  DELAYED_RESULT: { delivery: 'hold', label: 'Delayed — hold the reply until I deliver it' },
  DUPLICATE_RESULT: { delivery: 'twice', label: 'Duplicate — the same reply arrives twice' },
  CANCELLED: { delivery: 'hold', label: 'Cancelled — hold the reply (cancel, then deliver)' },
  RETRY_OLD_REPLY: { delivery: 'hold', label: 'Retry old reply — hold every attempt (cancel, retry, deliver attempt 1)' },
  ACCESS_REMOVED: { delivery: 'hold', label: 'Access removed — hold the reply (remove access, then deliver)' },
  CONTEXT_REMOVED: { delivery: 'hold', label: 'Context removed — hold the reply (correct/delete an instruction, then deliver)' },
  FAILED: { delivery: 'fail', label: 'Failed — the first attempt returns an error' },
};

const normalize = (s) => String(s || '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

let prepared = null;
function preparedReplies() {
  if (prepared) return prepared;
  prepared = new Map();
  try {
    const cases = JSON.parse(fs.readFileSync(path.join(config.sampleDataDir, 'ai_cases.json'), 'utf8'));
    const ex = cases.example;
    if (ex?.selection && ex?.proposed_text) prepared.set(normalize(ex.selection), ex.proposed_text);
  } catch {
    /* no prepared file: the generic rewrites still work */
  }
  return prepared;
}

// Generic plain-English rewrites. Applied in order; none touches a number.
const RULES = [
  [/\baggregate liability\b/g, 'total liability'],
  [/\bshall not exceed\b/g, 'is limited to'],
  [/\bshall protect\b/g, 'must protect'],
  [/\bis permitted only for\b/g, 'is allowed only for'],
  [/\btakes effect on\b/g, 'starts on'],
  [/\bThis amount is subject to\b/g, 'This amount depends on'],
  [/\bprior to\b/gi, 'before'],
  [/\bin accordance with\b/gi, 'under'],
  [/\bpursuant to\b/gi, 'under'],
  [/\bnotwithstanding\b/gi, 'despite'],
  [/\bcommence\b/gi, 'start'],
  [/\bshall\b/g, 'must'],
];

const numbers = (s) => (s.match(/\d[\d,.]*/g) || []).join('|');

/**
 * The simulated model. Input: only what the service is allowed to see
 * (selection, instruction, chosen case instructions). Never the whole draft.
 * @returns {{ proposedText: string, unchanged: boolean, note: string }}
 */
export function generateReply({ selection }) {
  const hit = preparedReplies().get(normalize(selection));
  if (hit) return { proposedText: hit, unchanged: hit === selection, note: 'Prepared reply from ai_cases.json' };
  let out = selection;
  for (const [re, to] of RULES) out = out.replace(re, to);
  out = out.replace(/ {2,}/g, ' ');
  // Safety: a rewrite must never change an amount, date or number.
  if (numbers(out) !== numbers(selection)) out = selection;
  if (out === selection) return { proposedText: selection, unchanged: true, note: 'No clearer wording found' };
  return { proposedText: out, unchanged: false, note: 'Plain-English rewrite (demo rules)' };
}
