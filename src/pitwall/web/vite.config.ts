import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// The Pit Wall web app. Built into dist/pitwall and served by src/pitwall/server.ts.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('../../../dist/pitwall', import.meta.url)),
    emptyOutDir: true,
  },
});
