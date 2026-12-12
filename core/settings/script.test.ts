// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ARGS_PREFIX,
  buildArgsRegex,
  buildScript,
  CHUNK,
  TEMPLATE,
  type WriteParts,
} from './script';

const REAL_DIR = 'C:\\Users\\someone\\.glzr\\zebar\\axi-bar\\user';

const base = (over: Partial<WriteParts> = {}): WriteParts => ({
  dir: REAL_DIR,
  file: 'settings.json',
  mode: 'W',
  last: true,
  backup: true,
  base64: 'eyJhIjoxfQ==',
  ...over,
});

const fullCommand = (parts: WriteParts): string => `${ARGS_PREFIX.join(' ')} ${buildScript(parts)}`;
const matches = (text: string): boolean => new RegExp(buildArgsRegex()).test(text);

describe('settings script: constants', () => {
  it('uses 8000-char chunks and the non-interactive PowerShell prefix', () => {
    expect(CHUNK).toBe(8000);
    expect(ARGS_PREFIX).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
  });

  it('the template declares every slot and a .bak copy of the previous file', () => {
    for (const slot of ['@DIR@', '@FILE@', '@MODE@', '@LAST@', '@BACKUP@', '@B64@']) {
      expect(TEMPLATE).toContain(slot);
    }
    expect(TEMPLATE).toContain('.bak');
    expect(TEMPLATE).toContain('Move-Item');
  });
});

describe('buildScript', () => {
  it('substitutes every slot and leaves no placeholder behind', () => {
    const script = buildScript(base({ mode: 'A', last: false, backup: true }));
    expect(script).toContain(`$d='${REAL_DIR}'`);
    expect(script).toContain("$f='settings.json'");
    expect(script).toContain("$m='A'");
    expect(script).toContain('$e=0');
    expect(script).toContain('$k=1');
    expect(script).toContain("$b='eyJhIjoxfQ=='");
    expect(script).not.toMatch(/@[A-Z0-9]+@/);
  });

  it('encodes last and backup flags as 1/0', () => {
    const script = buildScript(base({ mode: 'W', last: true, backup: false }));
    expect(script).toContain("$m='W'");
    expect(script).toContain('$e=1');
    expect(script).toContain('$k=0');
  });

  it('copies the previous file to <file>.bak only behind the backup flag, before Move-Item', () => {
    const script = buildScript(base());
    const copy = script.indexOf("Copy-Item -Force $p ($p+'.bak')");
    const move = script.indexOf('Move-Item -Force $t $p');
    expect(copy).toBeGreaterThan(-1);
    expect(move).toBeGreaterThan(copy);
    expect(script).toContain('$k -eq 1');
    expect(script).toContain('Test-Path $p');
  });
});

describe('buildArgsRegex', () => {
  it('is anchored', () => {
    const re = buildArgsRegex();
    expect(re.startsWith('^')).toBe(true);
    expect(re.endsWith('$')).toBe(true);
  });

  it('compiles', () => {
    expect(() => new RegExp(buildArgsRegex())).not.toThrow();
  });

  it.each([
    ['W', true],
    ['W', false],
    ['A', true],
    ['A', false],
  ] as const)('matches the generated command for mode %s, last=%s', (mode, last) => {
    expect(matches(fullCommand(base({ mode, last })))).toBe(true);
  });

  it('matches backup 0 and 1', () => {
    expect(matches(fullCommand(base({ backup: false })))).toBe(true);
    expect(matches(fullCommand(base({ backup: true })))).toBe(true);
  });

  it('matches a real pack path and a max-size chunk', () => {
    expect(matches(fullCommand(base({ base64: 'A'.repeat(CHUNK) })))).toBe(true);
    expect(matches(fullCommand(base({ base64: 'QUJD+/==' })))).toBe(true);
  });

  it('rejects extra trailing text', () => {
    expect(matches(`${fullCommand(base())}; whoami`)).toBe(false);
    expect(matches(`${fullCommand(base())} `)).toBe(false);
  });

  it('rejects extra leading text or a different prefix', () => {
    expect(matches(`x${fullCommand(base())}`)).toBe(false);
    expect(matches(buildScript(base()))).toBe(false);
  });

  it("rejects a quote or ';' in dir", () => {
    expect(matches(fullCommand(base({ dir: "C:\\a';whoami;'\\user" })))).toBe(false);
    expect(matches(fullCommand(base({ dir: "C:\\it's\\user" })))).toBe(false);
    expect(matches(fullCommand(base({ dir: 'C:\\a;b\\user' })))).toBe(false);
  });

  it('rejects a dir that is not an absolute drive path', () => {
    expect(matches(fullCommand(base({ dir: 'user' })))).toBe(false);
  });

  it.each(['a/b.json', 'a b.json', '', '..\\x.json', "a'b.json"])(
    'rejects file name %j',
    (file) => {
      expect(matches(fullCommand(base({ file })))).toBe(false);
    },
  );

  it('rejects base64 longer than 8000 chars', () => {
    expect(matches(fullCommand(base({ base64: 'A'.repeat(CHUNK + 1) })))).toBe(false);
  });

  it.each(["abc'def", 'abc;def', 'abc def', 'abc-def', 'abc$(x)', ''])(
    'rejects non-base64 payload %j',
    (b64) => {
      expect(matches(fullCommand(base({ base64: b64 })))).toBe(false);
    },
  );
});
