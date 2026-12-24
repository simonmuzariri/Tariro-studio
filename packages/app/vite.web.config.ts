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
  plugins: [
    ...(rendererShared.plugins ?? []),
    {
      // The phone sends its camera to Tariro Studio on a computer (on the local network, http://)
      // or to a relay (https://): only the phone's page may connect beyond itself.
      name: 'tariro-phone-connect',
      transformIndexHtml: (html: string) => html.replace("connect-src 'self' blob:", "connect-src 'self' blob: http: https: ws: wss:"),
    },
  ],
  base: '/',
  build: {
    outDir: resolve(__dirname, 'out/web'),
    emptyOutDir: true,
    rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } },
  },
});
