/**
 * Exec parameter templates: validates module-supplied params and substitutes them into
 * `argsTemplate`. Also builds the `argsRegex` fragments Zebar's shell allowlist is generated from;
 * the shared fixture `tests/fixtures/exec-templates.json` pins both sides to the same rules.
 */
import type { ExecParam, ExecSpec } from '../sdk/types';
import { withPowerShellUtf8 } from './shell';

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
const STRING_VALUE = /^[A-Za-z0-9 ._-]{1,200}$/;
const INTEGER_VALUE = /^-?[0-9]{1,10}$/;
const BASE64_VALUE = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64_MAX = 8000;

export class ExecParamError extends Error {
  constructor(
    readonly paramName: string,
    readonly reason: string,
  ) {
    super(`param "${paramName}" ${reason}`);
    this.name = 'ExecParamError';
  }
}

function checkValue(name: string, param: ExecParam, value: string): void {
  const fail = (reason: string): never => {
    throw new ExecParamError(name, reason);
  };
  switch (param.type) {
    case 'string': {
      const max = param.maxLength ?? 200;
      if (!STRING_VALUE.test(value) || value.length > max) {
        fail(`must match [A-Za-z0-9 ._-]{1,${max}}`);
      }
      return;
    }
    case 'integer': {
      if (!INTEGER_VALUE.test(value)) return fail('must match -?[0-9]{1,10}');
      const n = Number(value);
      if (param.min !== undefined && n < param.min) fail(`must be >= ${param.min}`);
      if (param.max !== undefined && n > param.max) fail(`must be <= ${param.max}`);
      return;
    }
    case 'boolean':
      if (value !== 'true' && value !== 'false') fail('must be "true" or "false"');
      return;
    case 'enum': {
      const allowed = param.enum ?? [];
      if (!allowed.includes(value)) fail(`must be one of ${allowed.join(', ')}`);
      return;
    }
    case 'base64': {
      const max = param.maxLength ?? BASE64_MAX;
      if (!BASE64_VALUE.test(value)) return fail('must be base64 (A-Z a-z 0-9 + / and = padding)');
      if (value.length > max) return fail(`must be at most ${max} characters`);
      if (value.length % 4 !== 0) fail('must be a multiple of 4 characters');
      return;
    }
  }
}

/** Validates `params` against the spec and returns the final args array. */
export function buildExecArgs(spec: ExecSpec, params?: Record<string, string>): string[] {
  const given = params ?? {};
  if (!('argsTemplate' in spec)) {
    if (Object.keys(given).length > 0) throw new Error('takes no params');
    return [...spec.args];
  }
  for (const name of Object.keys(given)) {
    if (!Object.hasOwn(spec.params, name)) throw new ExecParamError(name, 'is not declared');
  }
  for (const [name, param] of Object.entries(spec.params)) {
    const value = given[name];
    if (value === undefined) throw new ExecParamError(name, 'is missing');
    if (typeof value !== 'string') throw new ExecParamError(name, 'must be a string');
    checkValue(name, param, value);
  }
  return spec.argsTemplate.map((el) => el.replace(PLACEHOLDER, (_m, name: string) => given[name]!));
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Unanchored regex fragment matching every value `buildExecArgs` accepts for `param`. */
export function paramRegex(param: ExecParam): string {
  switch (param.type) {
    case 'string':
      return `[A-Za-z0-9 ._-]{1,${param.maxLength ?? 200}}`;
    case 'integer':
      return '-?[0-9]{1,10}';
    case 'boolean':
      return '(?:true|false)';
    case 'enum':
      return `(?:${(param.enum ?? []).map(escapeRegex).join('|')})`;
    case 'base64':
      return `[A-Za-z0-9+/=]{4,${param.maxLength ?? BASE64_MAX}}`;
  }
}

/**
 * Anchored `argsRegex` for the args of `spec` joined by single spaces. Built from the args Zebar
 * receives: PowerShell commands get the UTF-8 prefix from `shell.ts` (`withPowerShellUtf8`), so the
 * regex includes it (for templates, at the literal start of the `-Command` element).
 */
export function execArgsRegex(spec: ExecSpec): string {
  if (!('argsTemplate' in spec)) {
    return `^${withPowerShellUtf8(spec.program, spec.args).map(escapeRegex).join(' ')}$`;
  }
  const parts = withPowerShellUtf8(spec.program, spec.argsTemplate).map((el) => {
    let out = '';
    let last = 0;
    for (const m of el.matchAll(PLACEHOLDER)) {
      out += escapeRegex(el.slice(last, m.index));
      out += paramRegex(spec.params[m[1]!]!);
      last = m.index + m[0].length;
    }
    return out + escapeRegex(el.slice(last));
  });
  return `^${parts.join(' ')}$`;
}
