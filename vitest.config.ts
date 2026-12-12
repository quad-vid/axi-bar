import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';

export default defineConfig({
  plugins: [svelte(), svelteTesting()],
  test: {
    environment: 'jsdom',
    include: ['core/**/*.test.ts', 'modules/**/*.test.ts', 'tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['core/**', 'modules/**'],
      exclude: ['**/*.test.ts', 'core/entries/**', 'core/**/*.css', '**/*.md'],
      reporter: ['text', 'html'],
      // PRD §9.1: >= 85 % lines on registry, settings, runtime, slots (and quota logic later).
      thresholds: { lines: 85, functions: 85, statements: 85, branches: 80 },
    },
  },
});
