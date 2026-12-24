import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import { rendererShared } from './vite.shared';

// Workspace packages are bundled (not externalized) so the packaged app never depends on
// workspace symlinks at runtime.
// fflate stays external: its Node ESM build declares `require`, which clashes with the ESM shim.
const bundled = ['@tariro-studio/core', '@tariro-studio/extensions', 'zod'];

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: bundled },
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } },
    },
  },
  preload: {
    // Sandboxed preloads must be a single CommonJS file that only requires 'electron'.
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        external: ['electron'],
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    ...rendererShared,
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } },
    },
  },
});
