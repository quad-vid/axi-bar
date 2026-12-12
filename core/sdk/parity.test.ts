/**
 * Parity between the JSON Schemas in `schemas/` (checked with Ajv, dev-only) and the
 * dependency-free validator used at runtime: both must reach the same accept/reject verdict.
 * Cross-field rules that JSON Schema cannot express (secret declared in permissions, defaults
 * inside enum/min/max, regex validity, exec template placeholders ↔ params) are covered in `validate.test.ts` instead.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import { gpuTemp, minimal, powerNet, quota, sectionOnly } from './manifest.fixtures';
import { validateManifest, validateModulesIndex, validateSettingsSchema } from './validate';

const load = (name: string): object =>
  JSON.parse(readFileSync(join(process.cwd(), 'core/sdk/schemas', name), 'utf8')) as object;

const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false });
ajv.addSchema(load('settings.schema.json'));
const manifestSchema = ajv.compile(load('manifest.schema.json'));
const settingsSchema = ajv.getSchema('https://axi-bar.local/schemas/settings.schema.json')!;
const indexSchema = ajv.compile(load('modules-index.schema.json'));

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- test table builder

const clone = (v: unknown): Json => structuredClone(v) as Json;
const ui = (): Json => clone(minimal('ui'));
const script = (): Json => clone(minimal('script'));
const stream = (): Json => clone(minimal('stream'));
const noSlot = (patch: Json = {}): Json => {
  const m = ui();
  delete m.slot;
  return { ...m, ...patch };
};
const SECTION = { entry: 's.js', title: 'S', order: 1 };
const withSettings = (properties: Json): Json => ({
  ...ui(),
  settings: { type: 'object', properties },
});
const withCommand = (patch: Json): Json => {
  const m = script();
  Object.assign(m.command, patch);
  return m;
};

const manifestCases: [name: string, value: unknown, valid: boolean][] = [
  // valid
  ['power-net (PRD §5.4)', powerNet, true],
  ['gpu-temp (PRD §6.1.1)', gpuTemp, true],
  ['quota (PRD §10.5)', quota, true],
  ['minimal script', script(), true],
  ['minimal stream', stream(), true],
  ['minimal ui', ui(), true],
  ['ui with a stage entry', { ...ui(), stage: 'stage.js' }, true],
  ['stage entry with an absolute path', { ...ui(), stage: '/stage.js' }, false],
  ['spectrum provider', { ...ui(), permissions: { providers: ['spectrum'] } }, true],
  ['section-only fixture (no slot)', sectionOnly, true],
  ['sidebarSection without slot', noSlot({ sidebarSection: SECTION }), true],
  ['neither slot nor sidebarSection', noSlot(), false],
  ['panel without slot', noSlot({ sidebarSection: SECTION, panel: 'p.js' }), false],
  [
    'actions without slot',
    noSlot({ sidebarSection: SECTION, actions: { click: 'openSidebar' } }),
    false,
  ],
  ['collapse without slot', noSlot({ sidebarSection: SECTION, collapse: 'auto' }), false],
  ['priority bounds 0 and 100', { ...ui(), priority: 0 }, true],
  ['priority 100', { ...ui(), priority: 100 }, true],
  ['semver with prerelease and build', { ...ui(), version: '1.2.3-rc.1+build.5' }, true],
  ['apiVersion 2 (registry rejects, not the validator)', { ...ui(), apiVersion: 2 }, true],
  [
    'https origin with port',
    { ...ui(), permissions: { http: ['https://example.com:8443'] } },
    true,
  ],
  ['hostname origin', { ...ui(), permissions: { http: ['http://localhost'] } }, true],
  [
    'native http with secret files',
    {
      ...ui(),
      permissions: {
        http: ['http://127.0.0.1:3876'],
        httpNative: ['http://127.0.0.1:3876'],
        secrets: ['sp-api-token'],
        secretFiles: { 'sp-api-token': ['%LOCALAPPDATA%\\SP\\token', 'C:\\Users\\x\\token'] },
      },
    },
    true,
  ],
  [
    'httpNative with a path',
    { ...ui(), permissions: { httpNative: ['http://127.0.0.1:3876/x'] } },
    false,
  ],
  ['secretFiles relative path', { ...ui(), permissions: { secretFiles: { a: ['token'] } } }, false],
  ['secretFiles empty list', { ...ui(), permissions: { secretFiles: { a: [] } } }, false],
  [
    'secretFiles bad name',
    { ...ui(), permissions: { secretFiles: { 'Bad Name': ['C:\\t'] } } },
    false,
  ],
  ['glazewm action', { ...ui(), actions: { click: 'glazewm:focus --workspace 1' } }, true],
  [
    'numeric map placeholders',
    withCommand({ map: { progress: '{data.a.0}', badge: '{data.n}' } }),
    true,
  ],
  ['ui with panel only extras', { ...ui(), panel: 'sub/panel.js', panelMode: 'sidebar' }, true],
  [
    'templated exec',
    {
      ...ui(),
      execs: {
        open: {
          program: 'code',
          argsTemplate: ['{p}'],
          params: { p: { type: 'enum', enum: ['a'] } },
        },
      },
    },
    true,
  ],
  [
    'array setting',
    withSettings({ a: { type: 'array', items: { type: 'string' }, default: ['x'] } }),
    true,
  ],
  [
    'nested group',
    withSettings({ g: { type: 'object', properties: { a: { type: 'boolean', default: true } } } }),
    true,
  ],
  // invalid
  ['not an object', 'x', false],
  ['null', null, false],
  ['missing id', { ...ui(), id: undefined }, false],
  ['uppercase id', { ...ui(), id: 'Bad' }, false],
  ['one-char id', { ...ui(), id: 'a' }, false],
  ['33-char id', { ...ui(), id: 'a'.repeat(33) }, false],
  ['32-char id', { ...ui(), id: 'a'.repeat(32) }, true],
  ['empty name', { ...ui(), name: '' }, false],
  ['two-part version', { ...ui(), version: '1.0' }, false],
  ['leading-zero version', { ...ui(), version: '01.0.0' }, false],
  ['string apiVersion', { ...ui(), apiVersion: '1' }, false],
  ['zero apiVersion', { ...ui(), apiVersion: 0 }, false],
  ['fractional apiVersion', { ...ui(), apiVersion: 1.5 }, false],
  ['unknown kind', { ...ui(), kind: 'daemon' }, false],
  ['unknown slot', { ...ui(), slot: 'top' }, false],
  ['priority 101', { ...ui(), priority: 101 }, false],
  ['priority -1', { ...ui(), priority: -1 }, false],
  ['priority 1.5', { ...ui(), priority: 1.5 }, false],
  ['bad collapse', { ...ui(), collapse: 'always' }, false],
  ['bad panelMode', { ...ui(), panelMode: 'modal' }, false],
  ['unknown top-level key', { ...ui(), foo: 1 }, false],
  ['depends with bad id', { ...ui(), depends: ['Bad Id'] }, false],
  ['depends duplicates', { ...ui(), depends: ['aa', 'aa'] }, false],
  ['script without command', { ...script(), command: undefined }, false],
  ['stream without command', { ...stream(), command: undefined }, false],
  ['script without interval', { ...script(), command: { program: 'x', args: [] } }, false],
  ['stream without interval (valid)', { ...stream(), command: { program: 'x', args: [] } }, true],
  ['ui without entry', { ...ui(), entry: undefined }, false],
  ['interval 999', withCommand({ interval: 999 }), false],
  ['interval 1000', withCommand({ interval: 1000 }), true],
  ['interval 1500.5', withCommand({ interval: 1500.5 }), false],
  ['timeout 0', withCommand({ timeoutMs: 0 }), false],
  ['empty program', withCommand({ program: '' }), false],
  ['command without args', withCommand({ args: undefined }), false],
  ['args not strings', withCommand({ args: [1] }), false],
  ['bad output', withCommand({ output: 'xml' }), false],
  ['unknown command key', withCommand({ shell: true }), false],
  ['unknown map key', withCommand({ map: { bogus: 'x' } }), false],
  ['map value not string', withCommand({ map: { text: 1 } }), false],
  ['progress with suffix', withCommand({ map: { progress: '{data.x}%' } }), false],
  ['level literal', withCommand({ map: { level: '0.5' } }), false],
  ['badge two placeholders', withCommand({ map: { badge: '{data.a}{data.b}' } }), false],
  ['text with free template', withCommand({ map: { text: 'a {data.x} b' } }), true],
  ['entry traversal', { ...ui(), entry: '../x.js' }, false],
  ['entry nested traversal', { ...ui(), entry: 'a/../../x.js' }, false],
  ['absolute entry', { ...ui(), entry: '/x.js' }, false],
  ['entry with scheme', { ...ui(), entry: 'https://x/y.js' }, false],
  ['sidebarSection without title', { ...ui(), sidebarSection: { entry: 's.js', order: 1 } }, false],
  ['unknown action', { ...ui(), actions: { hover: 'openPanel' } }, false],
  ['bad action target', { ...ui(), actions: { click: 'run' } }, false],
  [
    'exec with both arg kinds',
    { ...ui(), execs: { x: { program: 'a', args: [], argsTemplate: [], params: {} } } },
    false,
  ],
  ['exec without args', { ...ui(), execs: { x: { program: 'a' } } }, false],
  [
    'templated exec without params',
    { ...ui(), execs: { x: { program: 'a', argsTemplate: [] } } },
    false,
  ],
  ['bad exec id', { ...ui(), execs: { 'Bad Id': { program: 'a', args: [] } } }, false],
  [
    'unknown param type',
    { ...ui(), execs: { x: { program: 'a', argsTemplate: [], params: { p: { type: 'float' } } } } },
    false,
  ],
  [
    'enum param without enum',
    { ...ui(), execs: { x: { program: 'a', argsTemplate: [], params: { p: { type: 'enum' } } } } },
    false,
  ],
  [
    'exec string param with maxLength',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['--id={p}'],
          params: { p: { type: 'string', maxLength: 200 } },
        },
      },
    },
    true,
  ],
  [
    'exec base64 param maxLength 8000',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'base64', maxLength: 8000 } },
        },
      },
    },
    true,
  ],
  [
    'exec base64 param without maxLength',
    {
      ...ui(),
      execs: { x: { program: 'a', argsTemplate: ['{p}'], params: { p: { type: 'base64' } } } },
    },
    true,
  ],
  [
    'exec integer param with bounds',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'integer', min: 1, max: 9 } },
        },
      },
    },
    true,
  ],
  [
    'exec string param without maxLength',
    {
      ...ui(),
      execs: { x: { program: 'a', argsTemplate: ['{p}'], params: { p: { type: 'string' } } } },
    },
    false,
  ],
  [
    'exec string param maxLength 201',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'string', maxLength: 201 } },
        },
      },
    },
    false,
  ],
  [
    'exec string param maxLength 0',
    {
      ...ui(),
      execs: {
        x: { program: 'a', argsTemplate: ['{p}'], params: { p: { type: 'string', maxLength: 0 } } },
      },
    },
    false,
  ],
  [
    'exec base64 param maxLength 3 (regex {4,3} is invalid)',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'base64', maxLength: 3 } },
        },
      },
    },
    false,
  ],
  [
    'exec base64 param maxLength 4',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'base64', maxLength: 4 } },
        },
      },
    },
    true,
  ],
  [
    'exec base64 param maxLength 8001',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'base64', maxLength: 8001 } },
        },
      },
    },
    false,
  ],
  [
    'exec min on string param',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'string', maxLength: 5, min: 1 } },
        },
      },
    },
    false,
  ],
  [
    'exec max on enum param',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'enum', enum: ['a'], max: 1 } },
        },
      },
    },
    false,
  ],
  [
    'exec enum values on integer param',
    {
      ...ui(),
      execs: {
        x: { program: 'a', argsTemplate: ['{p}'], params: { p: { type: 'integer', enum: ['a'] } } },
      },
    },
    false,
  ],
  [
    'exec maxLength on integer param',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'integer', maxLength: 5 } },
        },
      },
    },
    false,
  ],
  [
    'exec enum value with metacharacter',
    {
      ...ui(),
      execs: {
        x: { program: 'a', argsTemplate: ['{p}'], params: { p: { type: 'enum', enum: ['a;b'] } } },
      },
    },
    false,
  ],
  [
    'exec enum value with colon and dot',
    {
      ...ui(),
      execs: {
        x: {
          program: 'a',
          argsTemplate: ['{p}'],
          params: { p: { type: 'enum', enum: ['ms-settings:wifi', 'v1.2'] } },
        },
      },
    },
    true,
  ],
  [
    'exec template with stray brace',
    {
      ...ui(),
      execs: {
        x: { program: 'a', argsTemplate: ['a{b', '{p}'], params: { p: { type: 'integer' } } },
      },
    },
    false,
  ],
  [
    'exec template with empty placeholder',
    {
      ...ui(),
      execs: {
        x: { program: 'a', argsTemplate: ['{}', '{p}'], params: { p: { type: 'integer' } } },
      },
    },
    false,
  ],
  [
    'http origin with path',
    { ...ui(), permissions: { http: ['http://127.0.0.1:8317/v1'] } },
    false,
  ],
  [
    'http origin trailing slash',
    { ...ui(), permissions: { http: ['http://127.0.0.1:8317/'] } },
    false,
  ],
  ['http wildcard', { ...ui(), permissions: { http: ['https://*.example.com'] } }, false],
  ['http without scheme', { ...ui(), permissions: { http: ['example.com'] } }, false],
  ['http ftp scheme', { ...ui(), permissions: { http: ['ftp://example.com'] } }, false],
  ['unknown provider', { ...ui(), permissions: { providers: ['gpu'] } }, false],
  ['bad secret name', { ...ui(), permissions: { secrets: ['Bad Name'] } }, false],
  ['toast not boolean', { ...ui(), permissions: { toast: 'yes' } }, false],
  ['legacy network permission', { ...ui(), permissions: { network: true } }, false],
  ['settings wrong type', { ...ui(), settings: { type: 'array', properties: {} } }, false],
  ['settings without properties', { ...ui(), settings: { type: 'object' } }, false],
  ['setting without default', withSettings({ a: { type: 'boolean' } }), false],
  ['null setting type', withSettings({ a: { type: 'null', default: null } }), false],
  [
    'unsupported keyword',
    withSettings({ a: { type: 'string', default: '', format: 'uri' } }),
    false,
  ],
  ['boolean default wrong type', withSettings({ a: { type: 'boolean', default: 'yes' } }), false],
  ['integer default fractional', withSettings({ a: { type: 'integer', default: 1.5 } }), false],
  ['minimum on string', withSettings({ a: { type: 'string', default: '', minimum: 1 } }), false],
  ['enum on integer', withSettings({ a: { type: 'integer', default: 1, enum: [1] } }), false],
  [
    'array of numbers',
    withSettings({ a: { type: 'array', items: { type: 'number' }, default: [] } }),
    false,
  ],
  ['array without items', withSettings({ a: { type: 'array', default: [] } }), false],
  [
    'array default non-strings',
    withSettings({ a: { type: 'array', items: { type: 'string' }, default: [1] } }),
    false,
  ],
  [
    'group nested twice',
    withSettings({ g: { type: 'object', properties: { h: { type: 'object', properties: {} } } } }),
    false,
  ],
  ['group without properties', withSettings({ g: { type: 'object' } }), false],
  [
    'group with default',
    withSettings({ g: { type: 'object', properties: {}, default: {} } }),
    false,
  ],
  [
    'secret on boolean',
    withSettings({ a: { type: 'boolean', default: true, 'x-axi-secret': 'k' } }),
    false,
  ],
  [
    'secret not a string',
    withSettings({ a: { type: 'string', default: '', 'x-axi-secret': 1 } }),
    false,
  ],
  ['empty enum', withSettings({ a: { type: 'string', default: '', enum: [] } }), false],
  [
    'negative minLength',
    withSettings({ a: { type: 'string', default: '', minLength: -1 } }),
    false,
  ],
];

describe('manifest: Ajv(schema) and own validator agree', () => {
  it.each(manifestCases)('%s', (_name, value, valid) => {
    // JSON round trip drops `undefined` keys like a real manifest.json would.
    const input: unknown = value === undefined ? value : JSON.parse(JSON.stringify(value));
    const own = validateManifest(input);
    const viaAjv = manifestSchema(input);
    expect({ own: own.ok, ajv: viaAjv }).toEqual({ own: valid, ajv: valid });
  });
});

const settingsCases: [name: string, value: unknown, valid: boolean][] = [
  ['quota settings', quota.settings, true],
  ['power-net settings', powerNet.settings, true],
  [
    'enum, bounds and pattern',
    {
      type: 'object',
      required: ['m'],
      properties: {
        m: { type: 'string', enum: ['a', 'b'], default: 'a', title: 'M', description: 'd' },
        r: { type: 'number', default: 0.5, minimum: 0, maximum: 1 },
        s: { type: 'string', default: '', minLength: 0, maxLength: 3, pattern: '^a*$' },
      },
    },
    true,
  ],
  ['empty properties', { type: 'object', properties: {} }, true],
  ['not an object', 5, false],
  ['array root', { type: 'array', properties: {} }, false],
  ['extra root key', { type: 'object', properties: {}, $ref: '#' }, false],
  ['missing default', { type: 'object', properties: { a: { type: 'string' } } }, false],
  ['missing type', { type: 'object', properties: { a: { default: 1 } } }, false],
  ['required not strings', { type: 'object', properties: {}, required: [1] }, false],
  [
    'array items with extras',
    {
      type: 'object',
      properties: { a: { type: 'array', default: [], items: { type: 'string', minLength: 1 } } },
    },
    false,
  ],
  [
    'title not a string',
    { type: 'object', properties: { a: { type: 'boolean', default: true, title: 1 } } },
    false,
  ],
  [
    'secret name bad pattern',
    { type: 'object', properties: { a: { type: 'string', default: '', 'x-axi-secret': 'Bad' } } },
    false,
  ],
];

describe('settings schema: Ajv(schema) and own validator agree', () => {
  it.each(settingsCases)('%s', (_name, value, valid) => {
    expect({ own: validateSettingsSchema(value).ok, ajv: settingsSchema(value) }).toEqual({
      own: valid,
      ajv: valid,
    });
  });
});

describe('modules index schema', () => {
  it.each([
    [{ modules: ['clock', 'gpu-temp'] }, true],
    [{ modules: [] }, true],
    [{}, false],
    [{ modules: 'clock' }, false],
    [{ modules: ['Clock'] }, false],
    [{ modules: ['clock'], extra: 1 }, false],
  ])('%j → %s', (value, valid) => {
    expect({ own: validateModulesIndex(value).ok, ajv: indexSchema(value) }).toEqual({
      own: valid,
      ajv: valid,
    });
  });
});
