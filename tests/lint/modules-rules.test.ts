import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { modulesConfig } from '../../eslint.config.js';

// Lint virtual files with only the modules/ block (no type-aware rules needed).
const eslint = new ESLint({
  cwd: new URL('../..', import.meta.url).pathname,
  overrideConfigFile: true,
  overrideConfig: [{ languageOptions: { sourceType: 'module' } }, modulesConfig],
});

async function ruleIds(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'parse-error');
}

describe('modules/ lint rules', () => {
  it('forbids importing zebar', async () => {
    expect(
      await ruleIds("import * as zebar from 'zebar';\nvoid zebar;\n", 'modules/x/index.js'),
    ).toContain('no-restricted-imports');
  });

  it('forbids zebar subpath imports', async () => {
    expect(await ruleIds("import x from 'zebar/foo';\nvoid x;\n", 'modules/x/index.js')).toContain(
      'no-restricted-imports',
    );
  });

  it.each(["import('zebar')", "import('zebar/foo')"])('forbids dynamic %s', async (expr) => {
    expect(await ruleIds(`void ${expr};\n`, 'modules/x/index.js')).toContain(
      'no-restricted-syntax',
    );
  });

  it('allows unrelated dynamic imports', async () => {
    expect(await ruleIds("void import('./other.js');\n", 'modules/x/index.js')).toEqual([]);
    expect(await ruleIds("void import('zebar-like');\n", 'modules/x/index.js')).toEqual([]);
  });

  it.each(['fetch', 'setInterval', 'setTimeout'])('forbids global %s', async (name) => {
    const ids = await ruleIds(`${name}(() => 1);\n`, 'modules/x/index.js');
    expect(ids).toContain('no-restricted-globals');
  });

  it('forbids window.fetch-style calls', async () => {
    expect(await ruleIds('window.setInterval(() => 1, 1000);\n', 'modules/x/index.js')).toContain(
      'no-restricted-syntax',
    );
  });

  it('does not apply outside modules/', async () => {
    expect(await ruleIds("fetch('x');\n", 'core/runtime/http.js')).toEqual([]);
  });

  it('allows clean module code', async () => {
    expect(await ruleIds('export const a = 1;\n', 'modules/x/index.js')).toEqual([]);
  });
});
