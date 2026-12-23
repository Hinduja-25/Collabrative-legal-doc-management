// Small fetch wrapper. The session lives in an httpOnly cookie, so requests
// just include credentials. Errors carry the HTTP status and server message.
export const SESSION_ENDED = 'lw:session-ended';

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `Request failed (${status})`);
    this.status = status;
    this.body = body || {};
  }
}

async function request(method, url, body, opts = {}) {
  const init = { method, credentials: 'include', headers: { ...(opts.headers || {}) } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  // The session ended on the server (expired, or logged out in another tab).
  // Auth calls handle 401 themselves; everything else tells the app to log in again.
  if (res.status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new Event(SESSION_ENDED));
  if (opts.raw) {
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
    return res;
  }
  const data = res.status === 204 ? null : await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body, opts) => request('POST', url, body ?? {}, opts),
  patch: (url, body) => request('PATCH', url, body),
  del: (url) => request('DELETE', url),
  raw: (url) => request('GET', url, undefined, { raw: true }),
  upload: (url, formData) => request('POST', url, formData),
};

export function qs(params) {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  return s.toString() ? `?${s}` : '';
}
