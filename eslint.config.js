import js from '@eslint/js';
import globals from 'globals';
import svelte from 'eslint-plugin-svelte';
import tseslint from 'typescript-eslint';
import svelteParser from 'svelte-eslint-parser';

const MODULE_MESSAGE = 'use ctx.http / ctx.schedule';
const ZEBAR_MESSAGE = 'Modules receive ctx; they never import zebar.';

/** Rules for modules/**: no zebar, no fetch, no timers (PRD §4, §9.1). */
export const modulesConfig = /** @type {import('eslint').Linter.Config} */ ({
  files: ['modules/**/*.{js,ts,svelte}'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        paths: [{ name: 'zebar', message: ZEBAR_MESSAGE }],
        patterns: [{ group: ['zebar/*'], message: ZEBAR_MESSAGE }],
      },
    ],
    'no-restricted-globals': [
      'error',
      ...['fetch', 'setInterval', 'setTimeout'].map((name) => ({ name, message: MODULE_MESSAGE })),
    ],
    'no-restricted-syntax': [
      'error',
      ...['fetch', 'setInterval', 'setTimeout'].map((name) => ({
        selector: `CallExpression[callee.object.name=/^(window|globalThis|self)$/][callee.property.name='${name}']`,
        message: MODULE_MESSAGE,
      })),
      {
        selector:
          "ImportExpression[source.value='zebar'], ImportExpression[source.value=/^zebar\\//]",
        message: ZEBAR_MESSAGE,
      },
    ],
  },
});

export default tseslint.config(
  {
    ignores: [
      'design/**',
      'spikes/**',
      'odd/**',
      'dist/**',
      'dist-modules/**',
      '.dist-modules-*/**',
      'coverage/**',
      'test-results/**',
      'playwright-report/**',
      '.vite/**',
      'tests/fixtures/**',
      'tests/lint/fixtures/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,svelte}'],
    extends: [tseslint.configs.recommendedTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.svelte'],
      },
    },
  },
  ...svelte.configs['flat/recommended'],
  {
    files: ['**/*.svelte'],
    languageOptions: {
      parser: svelteParser,
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: ['**/*.{js,mjs}'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { ...globals.node } },
  },
  modulesConfig,
);
