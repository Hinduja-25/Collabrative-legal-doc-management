// Limits per person: so many messages a minute, and one at a time. Kept in this
// server's memory, which is enough while the app runs as one process.
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';

const recent = new Map(); // user id -> times of the last minute
const busy = new Set();

/** Runs fn for this user, or throws 429. */
export async function limited(userId, fn) {
  const now = Date.now();
  for (const [id, list] of recent) if (list[list.length - 1] < now - 60_000) recent.delete(id);
  const times = (recent.get(userId) || []).filter((t) => t > now - 60_000);
  if (times.length >= config.assistant.perMinute) throw new HttpError(429, 'That was a lot of messages in one minute. Please wait a moment and try again.');
  if (busy.has(userId)) throw new HttpError(429, 'The assistant is still answering your last message.');
  recent.set(userId, [...times, now]);
  busy.add(userId);
  try {
    return await fn();
  } finally {
    busy.delete(userId);
  }
}
