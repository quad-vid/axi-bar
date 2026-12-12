import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Relative base: Zebar serves the built files from disk.
export default defineConfig({
  base: './',
  plugins: [svelte()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        bar: resolve(import.meta.dirname, 'bar.html'),
        panel: resolve(import.meta.dirname, 'panel.html'),
        sidebar: resolve(import.meta.dirname, 'sidebar.html'),
        toggle: resolve(import.meta.dirname, 'toggle.html'),
        settings: resolve(import.meta.dirname, 'settings.html'),
        stage: resolve(import.meta.dirname, 'stage.html'),
      },
    },
  },
});
