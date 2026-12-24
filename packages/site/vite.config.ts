/**
 * The website, built to dist/ and served at / by the Tariro server. Its files live under
 * /site-assets/ so they never share a path with the app's (/assets/, /models/, /pyodide/…),
 * which the server serves beside it with the app's page at /app/.
 */
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/',
  publicDir: 'public',
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    assetsDir: 'site-assets',
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8787', '/app': 'http://127.0.0.1:8787', '/downloads': 'http://127.0.0.1:8787' } },
});
