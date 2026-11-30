import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The SPA is served as Worker static assets under /app; the Worker owns /mcp, /oauth and the API.
export default defineConfig({
  base: '/app/',
  resolve: { alias: { '~': decodeURI(new URL('./src', import.meta.url).pathname) } },
  plugins: [tailwindcss(), react()],
  // Assets land under dist/app so the Worker serves them at the same /app/ URLs.
  build: { outDir: 'dist/app' },
  // VITE_DATA=live talks to `wrangler dev` (8787 unless WORKER_URL says otherwise) through this proxy.
  server: { proxy: { '/api': process.env.WORKER_URL ?? 'http://localhost:8787' } },
});
