// Runs one tool: known name, valid arguments, then the handler, which checks
// access. Errors become answers; nothing about them is told or logged in detail.
import { HttpError } from '../lib/errors.js';
import { Answer } from './responseFormatter.js';
import { notFound } from './resolve.js';
import { TOOLS } from './toolRegistry.js';

/** Valid arguments for a tool, or null. Empty values count as left out. */
export function checkCall(call) {
  if (!call || typeof call.tool !== 'string' || !Object.hasOwn(TOOLS, call.tool)) return null;
  const given = call.args && typeof call.args === 'object' && !Array.isArray(call.args) ? call.args : {};
  const args = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== '' && v !== null && v !== undefined));
  const parsed = TOOLS[call.tool].schema.safeParse(args);
  return parsed.success ? { tool: call.tool, args: parsed.data } : null;
}

export async function runTool(call, ctx) {
  try {
    return await TOOLS[call.tool].run(call.args, ctx);
  } catch (e) {
    if (e instanceof Answer) return e.reply;
    if (e instanceof HttpError && e.status === 404) return notFound().reply;
    throw e;
  }
}
