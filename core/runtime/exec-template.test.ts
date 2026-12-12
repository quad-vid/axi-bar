import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExecSpec } from '../sdk/types';
import { withPowerShellUtf8 } from './shell';
import { buildExecArgs, execArgsRegex, ExecParamError, paramRegex } from './exec-template';

interface FixtureCase {
  name: string;
  exec: ExecSpec;
  argsRegex: string;
  /** `sent`: the args Zebar receives (after the PowerShell UTF-8 prefix); defaults to `args`. */
  accept: { params: Record<string, string>; args: string[]; sent?: string[] }[];
  reject: { params: Record<string, string>; error: string }[];
  mustNotMatch: string[];
}

const cases = JSON.parse(
  readFileSync(join(process.cwd(), 'tests/fixtures/exec-templates.json'), 'utf8'),
) as FixtureCase[];

describe('exec-templates fixture', () => {
  it('has at least 8 cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
  });

  describe.each(cases)('$name', (c) => {
    it('execArgsRegex equals the fixture regex', () => {
      expect(execArgsRegex(c.exec)).toBe(c.argsRegex);
    });

    it.each(c.accept.map((a) => [JSON.stringify(a.params), a] as const))(
      'accepts %s',
      (_label, a) => {
        const args = buildExecArgs(c.exec, a.params);
        expect(args).toEqual(a.args);
        const sent = withPowerShellUtf8(c.exec.program, args);
        expect(sent).toEqual(a.sent ?? a.args);
        expect(new RegExp(c.argsRegex).test(sent.join(' '))).toBe(true);
      },
    );

    it.each(c.reject.map((r) => [JSON.stringify(r.params), r] as const))(
      'rejects %s',
      (_label, r) => {
        expect(() => buildExecArgs(c.exec, r.params)).toThrow(r.error);
      },
    );

    it('regex rejects mustNotMatch strings', () => {
      const re = new RegExp(c.argsRegex);
      for (const s of c.mustNotMatch) expect(re.test(s), s).toBe(false);
    });
  });
});

describe('paramRegex', () => {
  it('builds the unanchored fragment per type', () => {
    expect(paramRegex({ type: 'string', maxLength: 5 })).toBe('[A-Za-z0-9 ._-]{1,5}');
    expect(paramRegex({ type: 'integer' })).toBe('-?[0-9]{1,10}');
    expect(paramRegex({ type: 'boolean' })).toBe('(?:true|false)');
    expect(paramRegex({ type: 'enum', enum: ['a.b', 'c'] })).toBe('(?:a\\.b|c)');
    expect(paramRegex({ type: 'base64' })).toBe('[A-Za-z0-9+/=]{4,8000}');
  });
});

describe('buildExecArgs edge cases', () => {
  const base64 = (maxLength?: number): ExecSpec => ({
    program: 'p',
    argsTemplate: ['{v}'],
    params: { v: { type: 'base64', ...(maxLength ? { maxLength } : {}) } },
  });

  it('base64 defaults to 8000 characters', () => {
    expect(buildExecArgs(base64(), { v: 'QUJD'.repeat(2000) })).toHaveLength(1);
    expect(() => buildExecArgs(base64(), { v: 'QUJD'.repeat(2001) })).toThrow(/at most 8000/);
  });

  it('static exec accepts undefined or empty params', () => {
    const spec: ExecSpec = { program: 'p', args: ['a'] };
    expect(buildExecArgs(spec)).toEqual(['a']);
    expect(buildExecArgs(spec, {})).toEqual(['a']);
  });

  it('ExecParamError exposes name and reason', () => {
    try {
      buildExecArgs(base64(), {});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ExecParamError);
      expect((e as ExecParamError).paramName).toBe('v');
      expect((e as ExecParamError).reason).toBe('is missing');
    }
  });
});
