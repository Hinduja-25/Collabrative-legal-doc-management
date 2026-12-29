import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The dev server proxies the API and Socket.IO to Express, so the browser sees
// one origin and the httpOnly session cookie works without cross-site settings.
//
// API routes have no /api prefix, so each top-level API path is proxied.
// A few page URLs share a path with the API (/documents/:id, /reviews/:id,
// /search). When the browser loads one of those as a page (Accept: text/html),
// the React app is served instead; fetch() calls still reach Express.
// Downloads (/files/:id/download, .../export.docx) are not page URLs, so they
// always go to Express.
const API_ROOTS = [
  'auth', 'matters', 'search', 'files', 'folders', 'invitations', 'branches', 'comments',
  'conflicts', 'compare', 'documents', 'findings', 'previews', 'reviews', 'revisions', 'health',
  'ai', 'ai-context', 'ai-requests', 'ai-proposals', 'assistant',
];
const PAGE_URL = /^\/(?:(?:documents|reviews)\/[^/]+|search)\/?$/;

function servePage(req) {
  const path = (req.url || '').split('?')[0];
  if ((req.headers.accept || '').includes('text/html') && PAGE_URL.test(path)) return '/index.html';
  return undefined;
}

function apiProxy() {
  // API_URL lets a second copy of the app run against another API port.
  const target = process.env.API_URL || 'http://localhost:4000';
  const proxy = { '/socket.io': { target, ws: true } };
  for (const root of API_ROOTS) {
    // Match "/root", "/root/..." or "/root?..." but not "/rootsomething".
    proxy[`^/${root}(?:[/?]|$)`] = { target, changeOrigin: false, bypass: servePage };
  }
  return proxy;
}

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy: apiProxy() },
  preview: { port: 5173, proxy: apiProxy() },
});
