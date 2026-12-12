import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ARGS_PREFIX } from '../settings/script';
import {
  APPBAR_ARGS_REGEX,
  APPBAR_HELPER_EXE,
  appBarHelperPath,
  buildAppBarArgs,
  buildReserveArgsRegex,
  buildReserveScript,
} from './reserve-script';

const joined = (pack: string): string => [...ARGS_PREFIX, buildReserveScript(pack)].join(' ');

describe('reserve script', () => {
  it.each(['axi-bar', 'my.pack_1', 'A'])('built script for "%s" matches the regex', (pack) => {
    expect(new RegExp(buildReserveArgsRegex(), 'u').test(joined(pack))).toBe(true);
  });

  it('puts the pack id in the window title', () => {
    expect(buildReserveScript('axi-bar')).toContain("$w='Zebar - axi-bar / sidebar';");
    expect(buildReserveScript('axi-bar')).not.toContain('@PACK@');
  });

  it.each(["a'b", 'a;b', 'a b', '', 'x'.repeat(65), 'a"b', 'a\nb'])(
    'rejects pack id %j',
    (pack) => {
      expect(() => buildReserveScript(pack)).toThrow(/invalid pack id/);
    },
  );

  it('is anchored: extra text before or after does not match', () => {
    const re = new RegExp(buildReserveArgsRegex(), 'u');
    const ok = joined('axi-bar');
    expect(buildReserveArgsRegex().startsWith('^')).toBe(true);
    expect(buildReserveArgsRegex().endsWith('$')).toBe(true);
    expect(re.test(`${ok};calc`)).toBe(false);
    expect(re.test(`x${ok}`)).toBe(false);
  });

  it('does not match a title slot with injected characters', () => {
    const re = new RegExp(buildReserveArgsRegex(), 'u');
    const bad = joined('axi-bar').replace('axi-bar', "a';calc;'b");
    expect(re.test(bad)).toBe(false);
  });
});

describe('native AppBar helper', () => {
  const re = new RegExp(APPBAR_ARGS_REGEX, 'u');

  it('lives in the pack bin folder', () => {
    expect(appBarHelperPath('C:\\Users\\me\\.glzr\\zebar\\axi-bar')).toBe(
      'C:\\Users\\me\\.glzr\\zebar\\axi-bar\\bin\\axi-appbar.exe',
    );
  });

  it.each(['axi-bar', 'my.pack_1', 'A'])('args for "%s" match the anchored regex', (pack) => {
    expect(re.test(buildAppBarArgs(pack).join(' '))).toBe(true);
  });

  it('the regex rejects extra arguments and other commands', () => {
    expect(re.test('reserve axi-bar extra')).toBe(false);
    expect(re.test('release axi-bar')).toBe(false);
    expect(re.test('x reserve axi-bar')).toBe(false);
  });

  it.each(["a'b", 'a b', '', 'x'.repeat(65)])('rejects pack id %j', (pack) => {
    expect(() => buildAppBarArgs(pack)).toThrow(/invalid pack id/);
  });

  it('is hardcoded identically in bin/AxiBar.psm1 so sync and the sidebar cannot drift', () => {
    const text = readFileSync(join(process.cwd(), 'bin/AxiBar.psm1'), 'utf8');
    expect(text).toContain(`$script:AppBarHelperExe = '${APPBAR_HELPER_EXE}'`);
    expect(text).toContain(`$script:AppBarArgsRegex = '${APPBAR_ARGS_REGEX}'`);
  });

  it('bin/AxiAppBar.cs validates the pack id with the same slot and uses the same window title', () => {
    const cs = readFileSync(join(process.cwd(), 'bin/AxiAppBar.cs'), 'utf8');
    expect(cs).toContain('"^[A-Za-z0-9._-]{1,64}$"');
    expect(cs).toContain('"Zebar - " + args[1] + " / sidebar"');
  });
});
