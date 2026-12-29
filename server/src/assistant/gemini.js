// Google Gemini, used only to choose a tool. Off unless ASSISTANT_AI=gemini and a
// key are set. The key goes in a header and is never logged or sent to a browser.
import { z } from 'zod';
import { config } from '../config.js';
import { SYSTEM_PROMPT, userTurn } from './systemPrompt.js';
import { TOOLS } from './toolRegistry.js';
import { checkCall } from './toolExecutor.js';

export const aiReady = () => config.assistant.ai === 'gemini' && !!config.assistant.apiKey;

// Gemini takes only part of JSON Schema.
function simple(s) {
  const out = {};
  for (const k of ['type', 'description', 'enum', 'required']) if (s[k] !== undefined) out[k] = s[k];
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, simple(v)]));
  return out;
}
let declarations;
export const functionDeclarations = () => (declarations ??= Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, parameters: simple(z.toJSONSchema(t.schema)) })));

export function requestBody(turn) {
  return {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: userTurn(turn) }] }],
    tools: [{ functionDeclarations: functionDeclarations() }],
    toolConfig: { functionCallingConfig: { mode: 'ANY' } },
    // Choosing a tool needs little thought. Only the "lite" models accept the smallest level.
    generationConfig: { thinkingConfig: { thinkingLevel: config.assistant.model.includes('lite') ? 'minimal' : 'low' } },
  };
}

/** The chosen tool with valid arguments, or null when the service fails, is slow or answers nonsense. */
export async function chooseTool(turn, { fetch = globalThis.fetch } = {}) {
  const { apiKey, model, timeoutMs } = config.assistant;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(requestBody(turn)),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { call: null, problem: `status ${res.status}` };
    const data = await res.json();
    const f = data?.candidates?.[0]?.content?.parts?.find((p) => p.functionCall)?.functionCall;
    const call = f ? checkCall({ tool: f.name, args: f.args }) : null;
    return { call, problem: call ? null : 'no valid tool' };
  } catch (e) {
    return { call: null, problem: e?.name === 'TimeoutError' ? 'timeout' : 'no connection' };
  }
}
