// Contract (JD-B-009): the args `helperArgs` builds, joined by single spaces, must match the
// `argsRegex` rules that `Get-AxiCoreRule` (bin/AxiBar.psm1) writes into zpack.json. The regex
// shapes below are copied from that function; evaluated as JS RegExp, `^…$`, no `m` flag.
import { describe, expect, it } from 'vitest';
import { helperArgs } from './helper';
import { toBase64Utf8 } from '../runtime/toast';

// ConvertTo-AxiRegexEscape: escapes regex metacharacters (the regex is evaluated by Zebar).
const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const HELPER_PREFIX = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File'; // $script:AxiHelperPrefixArgs
const BASE64_MAX = 8000; // $script:Base64Max

/** $head = '^' + escape(prefix) + ' ' + escape(<PackDir>\bin\axi.ps1) + ' ' */
const head = (packDir: string): string =>
  `^${escapeRegex(HELPER_PREFIX)} ${escapeRegex(`${packDir}\\bin\\axi.ps1`)} `;
const secretGetRule = (packDir: string, name: string): RegExp =>
  new RegExp(`${head(packDir)}secret get ${escapeRegex(name)}$`);
const secretStatusRule = (packDir: string, name: string): RegExp =>
  new RegExp(`${head(packDir)}secret status ${escapeRegex(name)}$`);
const toastRule = (packDir: string): RegExp => {
  const b64 = `[A-Za-z0-9+/=]{4,${String(BASE64_MAX)}}`;
  return new RegExp(
    `${head(packDir)}toast -Title64 ${b64}(?: -Body64 ${b64})?(?: -Tag [A-Za-z0-9][A-Za-z0-9._:-]{0,63})?$`,
  );
};

const packDirs = [
  'C:\\Users\\user\\AppData\\Roaming\\zebar\\axi-bar',
  'C:\\Users\\Me Te\\My Packs\\axi bar (x86)',
];

describe.each(packDirs)('helper args vs Get-AxiCoreRule (%s)', (packDir) => {
  it('secret get / status match their rules and only theirs', () => {
    const get = helperArgs(packDir, 'secret', 'get', 'cpa-management-key').join(' ');
    const status = helperArgs(packDir, 'secret', 'status', 'cpa-management-key').join(' ');
    expect(get).toMatch(secretGetRule(packDir, 'cpa-management-key'));
    expect(status).toMatch(secretStatusRule(packDir, 'cpa-management-key'));
    expect(get).not.toMatch(secretStatusRule(packDir, 'cpa-management-key'));
    expect(get).not.toMatch(secretGetRule(packDir, 'other'));
    expect(helperArgs(packDir, 'secret', 'set', 'cpa-management-key').join(' ')).not.toMatch(
      secretGetRule(packDir, 'cpa-management-key'),
    );
  });

  it('a toast with max-length title and body matches the toast rule', () => {
    // 120 / 400 chars of 4-byte emoji: the worst case for base64 length.
    const title = toBase64Utf8('😀'.repeat(120));
    const body = toBase64Utf8('😀'.repeat(400));
    expect(body.length).toBeLessThanOrEqual(BASE64_MAX);
    const tag = `quota.${'x'.repeat(58)}`;
    expect(tag).toHaveLength(64);
    const args = helperArgs(packDir, 'toast', '-Title64', title, '-Body64', body, '-Tag', tag);
    expect(args.join(' ')).toMatch(toastRule(packDir));
    const noBody = helperArgs(packDir, 'toast', '-Title64', title, '-Tag', 'quota.q').join(' ');
    expect(noBody).toMatch(toastRule(packDir));
  });

  it('rejects a toast whose base64 is over the cap or whose tag is invalid', () => {
    const huge = 'A'.repeat(BASE64_MAX + 4);
    expect(helperArgs(packDir, 'toast', '-Title64', huge).join(' ')).not.toMatch(
      toastRule(packDir),
    );
    expect(helperArgs(packDir, 'toast', '-Title64', 'QUJD', '-Tag', '-bad').join(' ')).not.toMatch(
      toastRule(packDir),
    );
  });
});
