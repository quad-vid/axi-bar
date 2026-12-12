// The engine core must not depend on the GL backend or the Axi host, nor read the wall clock or global randomness.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

const CORE = [
  'engine/engine.ts',
  'engine/audio.ts',
  'engine/director.ts',
  'engine/transition-engine.ts',
  'engine/flash.ts',
  'content/transitions.ts',
  'content/scenes.ts',
  'content/collections.ts',
  'content/backrooms.ts',
  'content/s3rl.ts',
  'content/editing.ts',
  'content/theme.ts',
];

/** Folders (and root files) of the GL backend and the Axi host: the core never imports them. */
const FORBIDDEN = ['render/', 'shaders/', 'overlay/', 'host/', 'stage', 'panel', 'index', 'styles'];

/** The source without comments (block and line), keeping string contents out of the way of `//` inside URLs. */
function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s\/\/.*$/gm, '');
}

const ROOT = join(import.meta.dirname, '..');
const read = (file: string): string => code(readFileSync(join(ROOT, file), 'utf8'));

/** A relative specifier of `file` as a module-root path without extension (`../content/theme` → `content/theme`). */
const resolved = (file: string, spec: string): string =>
  posix.join(posix.dirname(file), spec).replace(/\.[tj]s$/, '');

/** Module specifiers of the import/export-from statements of a file. */
function imports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\b(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/g))
    out.push(m[1]!);
  for (const m of src.matchAll(/\bimport\s*['"]([^'"]+)['"]/g)) out.push(m[1]!);
  for (const m of src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]!);
  return out;
}

describe('engine layering', () => {
  it.each(CORE)('%s imports no GL or host module', (file) => {
    const bad = imports(read(file)).filter((spec) => {
      if (!spec.startsWith('.')) return false;
      const target = resolved(file, spec);
      return FORBIDDEN.some((name) => target.startsWith(name));
    });
    expect(bad, `${file} imports ${bad.join(', ')}`).toEqual([]);
  });

  it('only imports core files or style/sdk-free modules from the core', () => {
    for (const file of CORE) {
      for (const spec of imports(read(file))) {
        expect(spec.startsWith('.'), `${file}: ${spec}`).toBe(true);
        expect(CORE, `${file}: ${spec}`).toContain(`${resolved(file, spec)}.ts`);
      }
    }
  });

  it('parses import statements, not comments', () => {
    expect(
      imports(
        code("// import x from './shaders';\n/* import y from './gl'; */\nimport z from './a';"),
      ),
    ).toEqual(['./a']);
    expect(imports("import { a } from './shaders';")).toEqual(['./shaders']);
    expect(imports("export * from './gl';")).toEqual(['./gl']);
  });

  it.each(CORE)('%s does not read the wall clock or global randomness', (file) => {
    expect(read(file)).not.toMatch(/Date\.now|performance\.now|Math\.random|requestAnimationFrame/);
  });
});
