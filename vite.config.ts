import { defineConfig } from 'vite';

// Relative base so the same build works on GitHub Pages (sub-path) and itch.io (iframe).
export default defineConfig({
  base: './',
  build: { target: 'es2020', chunkSizeWarningLimit: 800 },
  worker: { format: 'es' },
});
