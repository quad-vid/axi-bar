// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let root: string;
const script = new URL('../../scripts/build-modules.mjs', import.meta.url);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'axi-module-build-'));
  mkdirSync(join(root, 'modules'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function moduleFolder(id: string, manifestId = id, depends?: string[]): string {
  const dir = join(root, 'modules', id);
  mkdirSync(dir);
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify({
      id: manifestId,
      name: id,
      version: '0.1.0',
      apiVersion: 1,
      kind: 'ui',
      slot: 'left',
      entry: 'index.js',
      ...(depends && { depends }),
    }),
  );
  writeFileSync(join(dir, 'index.ts'), 'export function mount() {}\n');
  return dir;
}

function build(): void {
  execFileSync(process.execPath, [fileURLToPath(script), root], { stdio: 'pipe' });
}

describe('shipping modules', () => {
  it('builds a sorted index and browser ESM, skipping fixtures and logic-only folders', () => {
    moduleFolder('zulu');
    const dir = moduleFolder('alpha');
    mkdirSync(join(root, 'modules', 'cpamc-quota'));
    writeFileSync(join(dir, 'helper.ts'), 'export const label: string = "Alpha";');
    writeFileSync(join(dir, 'index.test.ts'), 'throw new Error("Never ship this");');
    writeFileSync(
      join(dir, 'index.ts'),
      "import { label } from './helper'; export function mount(el: HTMLElement) { el.textContent = label; }",
    );
    build();
    const out = join(root, 'dist-modules');
    expect(JSON.parse(readFileSync(join(out, 'modules.json'), 'utf8'))).toEqual({
      modules: ['alpha', 'zulu'],
    });
    expect(readFileSync(join(out, 'alpha/index.js'), 'utf8')).toContain('./helper.js');
    expect(readFileSync(join(out, 'alpha/helper.js'), 'utf8')).not.toContain(': string');
    expect(() => readFileSync(join(out, 'alpha/index.test.js'))).toThrow(/ENOENT/);
  });

  it("ships a module's fonts folder byte for byte, with the licences", () => {
    const dir = moduleFolder('lettered');
    mkdirSync(join(dir, 'fonts'));
    const bytes = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0, 255, 128]);
    writeFileSync(join(dir, 'fonts', 'face.woff2'), bytes);
    writeFileSync(join(dir, 'fonts', 'OFL-Face.txt'), 'SIL OPEN FONT LICENSE');
    writeFileSync(join(dir, 'fonts', 'notes.md'), 'not shipped');
    build();
    const out = join(root, 'dist-modules/lettered/fonts');
    expect(readFileSync(join(out, 'face.woff2'))).toEqual(bytes);
    expect(readFileSync(join(out, 'OFL-Face.txt'), 'utf8')).toBe('SIL OPEN FONT LICENSE');
    expect(() => readFileSync(join(out, 'notes.md'))).toThrow(/ENOENT/);
  });

  it('rejects a mismatched manifest without replacing the last good index', () => {
    moduleFolder('good');
    build();
    moduleFolder('bad', 'other');
    expect(build).toThrow(/does not match/);
    expect(JSON.parse(readFileSync(join(root, 'dist-modules/modules.json'), 'utf8'))).toEqual({
      modules: ['good'],
    });
  });

  it('builds a cross-module import when the module is in depends', () => {
    const other = moduleFolder('other');
    writeFileSync(join(other, 'api.ts'), 'export const x = 1;\n');
    const dir = moduleFolder('chip', 'chip', ['other']);
    writeFileSync(
      join(dir, 'index.ts'),
      "import type { T } from '../../core/sdk'; import { x } from '../other/api'; export const y: number = x;",
    );
    build();
    expect(readFileSync(join(root, 'dist-modules/chip/index.js'), 'utf8')).toContain(
      '../other/api.js',
    );
  });

  it('rejects a cross-module import without depends and keeps the last good index', () => {
    moduleFolder('good');
    build();
    const other = moduleFolder('other');
    writeFileSync(join(other, 'api.ts'), 'export const x = 1;\n');
    const dir = moduleFolder('chip');
    writeFileSync(join(dir, 'index.ts'), "import { x } from '../other/api'; export const y = x;");
    expect(build).toThrow(
      'chip/index.js: imports "../other/api" from module "other", which is not in depends',
    );
    expect(JSON.parse(readFileSync(join(root, 'dist-modules/modules.json'), 'utf8'))).toEqual({
      modules: ['good'],
    });
  });

  it('rejects a dynamic import without a string literal', () => {
    const dir = moduleFolder('dyn');
    writeFileSync(join(dir, 'index.ts'), 'export const load = (n: string) => import(n);');
    expect(build).toThrow('dyn/index.js: dynamic import() needs a string literal');
  });

  it('leaves dev-only modules out of the shipped output', () => {
    moduleFolder('alpha');
    moduleFolder('demo-stream');
    build();
    expect(JSON.parse(readFileSync(join(root, 'dist-modules/modules.json'), 'utf8'))).toEqual({
      modules: ['alpha'],
    });
    expect(() => readFileSync(join(root, 'dist-modules/demo-stream/manifest.json'))).toThrow(
      /ENOENT/,
    );
  });
});
