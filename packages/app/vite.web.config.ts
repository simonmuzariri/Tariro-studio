/**
 * The interface as a plain web app, for Android (Capacitor packages out/web into the APK) and for
 * trying it in a browser: `npm run build:web`. Without Electron the page uses the web bridge
 * (src/renderer/src/platform/webBridge.ts).
 */
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { rendererShared } from './vite.shared';

export default defineConfig({
  ...rendererShared,
  base: '/',
  build: {
    outDir: resolve(__dirname, 'out/web'),
    emptyOutDir: true,
    rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } },
  },
});
