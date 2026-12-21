// Errors with safe, generic messages. Denied access and "does not exist" look
// identical to the caller (404 "Not found"), so private names/ids never leak.
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra; // safe, non-sensitive details only (codes, ids the caller already knows)
  }
}

export const notFound = () => new HttpError(404, 'Not found');
export const badRequest = (msg = 'Bad request', extra) => new HttpError(400, msg, extra);
export const conflict = (msg, extra) => new HttpError(409, msg, extra);
export const unauthenticated = () => new HttpError(401, 'Please log in');

// Express async wrapper so thrown errors reach the error handler.
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
