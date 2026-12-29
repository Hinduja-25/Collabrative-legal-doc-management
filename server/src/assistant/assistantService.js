// One message in, one answer out:
//   button -> its tool; obvious words -> built-in rules; otherwise the AI service
//   chooses a tool, and if it cannot, the rules' best guess is used.
import { z } from 'zod';
import { logger } from '../lib/logger.js';
import { badRequest } from '../lib/errors.js';
import { makeContext } from './resolve.js';
import { checkCall, runTool } from './toolExecutor.js';
import { aiReady, chooseTool } from './gemini.js';
import { understand } from './rules.js';
import { TYPES } from './responseFormatter.js';

const Id = z.uuid().nullish();
const Ref = z.object({ type: z.enum(['case', 'document', 'file', 'review']), id: z.uuid(), branchId: Id });
const Call = z.object({ tool: z.string().max(40), args: z.record(z.string().max(40), z.union([z.string().max(300), z.number(), z.boolean()])).default({}) });

// Everything here comes from the browser, so ids are hints: resolve.js checks each one.
export const ChatBody = z.object({
  message: z.string().trim().min(1).max(1000).optional(),
  action: Call.optional(),
  context: z.object({ currentPage: z.string().regex(/^[a-z_]{1,30}$/).nullish(), matterId: Id, documentId: Id, branchId: Id, reviewId: Id, fileId: Id, activePanel: z.string().regex(/^[a-z_]{1,20}$/).nullish() }).default({}),
  history: z.array(z.discriminatedUnion('role', [
    z.object({ role: z.literal('user'), text: z.string().max(1000) }),
    z.object({ role: z.literal('assistant'), type: z.enum(TYPES), count: z.number().int().min(0).max(1000).optional() }),
  ])).max(16).default([]),
  // Rows of the last list in order; null for a row that cannot be opened.
  lastResults: z.array(Ref.nullable()).max(100).default([]),
  selected: z.array(Ref).max(2).default([]),
  lastQuery: Call.nullish(),
  tzOffset: z.number().int().min(-900).max(900).default(0),
}).refine((b) => b.message || b.action, { message: 'Nothing was asked' });

export async function answer(user, body, options = {}) {
  const started = Date.now();
  const ctx = makeContext(user, body, options.now);
  let call; let by = 'button'; let problem;
  if (body.action) {
    call = checkCall(body.action);
    if (!call) throw badRequest('Invalid request');
  } else {
    const guess = understand(body.message, ctx);
    by = 'rules';
    call = checkCall(guess);
    if (!(guess.sure && call) && aiReady()) {
      const chosen = await chooseTool({ message: body.message, history: body.history, page: body.context, lastQuery: body.lastQuery, today: new Date(ctx.now - ctx.tz * 60_000).toISOString().slice(0, 10) }, options);
      problem = chosen.problem || undefined;
      if (chosen.call) { call = chosen.call; by = 'gemini'; }
    }
    call ??= checkCall({ tool: 'replyWithNotice', args: { notice: 'not_understood' } });
  }
  let ok = false;
  try {
    const out = await runTool(call, ctx);
    ok = true;
    return out;
  } finally {
    logger.info({ tool: call.tool, by, ms: Date.now() - started, ok, ...(problem ? { problem } : {}) }, 'assistant'); // never the words
  }
}
