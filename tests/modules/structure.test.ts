// @vitest-environment node
// Enforces the module layout in docs/modules.md ("Module layout"), so every module reads the same way.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MODULES = new URL('../../modules/', import.meta.url).pathname;

/** Source files allowed at a module root, each with one role. Anything else goes in a subfolder. */
const ROLE_FILES = ['index', 'model', 'data', 'panel', 'section', 'stage', 'styles', 'manifest'];
/** Folders with a fixed meaning; any other folder is a domain folder (e.g. `engine/`, `scenes/`). */
const RESERVED_DIRS = ['__tests__', 'fonts', 'assets'];
/** A module with this many root source files must group its internals into domain folders. */
const MAX_ROOT_SOURCES = 8;

const ids = readdirSync(MODULES).filter((name) => statSync(join(MODULES, name)).isDirectory());

function entries(id: string) {
  const dir = join(MODULES, id);
  const all = readdirSync(dir, { withFileTypes: true });
  return {
    files: all.filter((e) => e.isFile()).map((e) => e.name),
    dirs: all.filter((e) => e.isDirectory()).map((e) => e.name),
  };
}

function kind(id: string): string {
  const raw = JSON.parse(readFileSync(join(MODULES, id, 'manifest.json'), 'utf8')) as {
    kind?: string;
  };
  return raw.kind ?? '';
}

function* sourceFiles(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* sourceFiles(path);
    else if (e.name.endsWith('.ts')) yield path;
  }
}

describe('module layout (docs/modules.md)', () => {
  it('finds the shipped modules', () => {
    expect(ids.length).toBeGreaterThan(0);
  });

  it('keeps only module folders in modules/', () => {
    const stray = readdirSync(MODULES).filter((name) => !ids.includes(name));
    expect(stray).toEqual([]);
  });

  describe.each(ids)('%s', (id) => {
    const { files, dirs } = entries(id);
    const sources = files.filter((f) => f.endsWith('.ts'));

    it('has a manifest.json and a README.md', () => {
      expect(files).toContain('manifest.json');
      expect(files).toContain('README.md');
    });

    it('has index.ts only when it is a ui module', () => {
      if (kind(id) === 'ui') expect(files).toContain('index.ts');
      else expect(sources.filter((f) => !f.endsWith('.test.ts'))).toEqual([]);
    });

    it('keeps only role files at the root', () => {
      const unknown = sources.filter((f) => !ROLE_FILES.includes(f.replace(/(\.test)?\.ts$/u, '')));
      expect(unknown).toEqual([]);
    });

    it('keeps the root small', () => {
      expect(sources.filter((f) => !f.endsWith('.test.ts')).length).toBeLessThanOrEqual(
        MAX_ROOT_SOURCES,
      );
    });

    it('names folders in kebab-case', () => {
      const bad = dirs.filter((d) => !RESERVED_DIRS.includes(d) && !/^[a-z][a-z0-9-]*$/u.test(d));
      expect(bad).toEqual([]);
    });

    it('keeps test helpers in __tests__/ and imports no harness from tests/', () => {
      const outside = [...sourceFiles(join(MODULES, id))]
        .filter((p) => p.endsWith('.test.ts'))
        .filter((p) => readFileSync(p, 'utf8').includes('tests/modules/'));
      expect(outside.map((p) => p.slice(MODULES.length))).toEqual([]);
    });
  });
});
