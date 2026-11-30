import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * `npm run build` writes the Chrome extension to dist/: manifest.json and theme.js (from public/),
 * the app page (index.html) and the service worker (background.js). Load dist/ unpacked at
 * chrome://extensions. `npm run dev:web` serves the app alone for UI work; it cannot collect listings.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Root-relative alias: `@/x` resolves to `<project>/src/x`.
  resolve: { alias: { '@': '/src' } },
  build: {
    // The lazily loaded map chunk is MapLibre GL (about 1.1 MB); everything else stays far below this.
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: { app: 'index.html', background: 'src/extension/background.ts' },
      // The manifest names the service worker's file, so it keeps a fixed name.
      output: { entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js') },
    },
  },
  server: {
    // Never watch folders the app does not import: statistics-server/data holds ~100,000 published
    // files, and watching them makes the dev server hang on start.
    watch: { ignored: ['**/statistics-server/**', '**/.venv/**', '**/dist/**', '**/scripts/**'] },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
