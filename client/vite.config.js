import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The dev server proxies the API and Socket.IO to Express, so the browser sees
// one origin and the httpOnly session cookie works without cross-site settings.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: false },
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
  preview: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:4000' },
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
});
