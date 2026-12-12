import { describe, expect, it } from 'vitest';
import { gpuTemp, minimal, powerNet, quota, sectionOnly } from './manifest.fixtures';
import { validateManifest, validateModulesIndex, validateSettingsSchema } from './validate';

type Json = Record<string, unknown>;

/** Deep clone of a fixture so each case can mutate it freely. */
function clone<T>(value: T): Json {
  return structuredClone(value) as unknown as Json;
}

function errorsOf(value: unknown): string[] {
  const result = validateManifest(value);
  if (result.ok) throw new Error('expected the manifest to be rejected');
  return result.errors;
}

describe('validateManifest: valid manifests', () => {
  it.each([
    ['power-net (PRD §5.4)', powerNet],
    ['gpu-temp (PRD §6.1.1)', gpuTemp],
    ['quota (PRD §10.5)', quota],
    ['minimal script', minimal('script')],
    ['minimal stream', minimal('stream')],
    ['minimal ui', minimal('ui')],
    ['section-only (no slot)', sectionOnly],
  ])('accepts %s and returns it unchanged', (_name, manifest) => {
    const result = validateManifest(clone(manifest));
    expect(result).toEqual({ ok: true, manifest });
  });

  it('accepts a numeric map field that is a single placeholder with a path', () => {
    const m = clone(gpuTemp);
    (m.command as Json).map = {
      progress: '{data.load}',
      level: '{data.list.0}',
      badge: '{data.n}',
    };
    expect(validateManifest(m).ok).toBe(true);
  });

  it('accepts a templated exec with typed params', () => {
    const m = clone(minimal('ui'));
    m.execs = {
      open: {
        program: 'code',
        argsTemplate: ['{path}', '--mode={mode}', '--line', '{line}'],
        params: {
          path: { type: 'base64', maxLength: 200 },
          mode: { type: 'enum', enum: ['a', 'b'] },
          line: { type: 'integer', min: 1, max: 10 },
        },
      },
    };
    expect(validateManifest(m).ok).toBe(true);
  });

  it('accepts native http with token files for a declared secret', () => {
    expect(
      validateManifest({
        ...minimal('ui'),
        permissions: {
          http: ['http://127.0.0.1:3876'],
          httpNative: ['http://127.0.0.1:3876'],
          secrets: ['sp-api-token'],
          secretFiles: { 'sp-api-token': ['%LOCALAPPDATA%\\SP\\token', 'C:\\Users\\x\\token'] },
        },
      }).ok,
    ).toBe(true);
  });

  it('accepts apiVersion 2 so the registry can reject it with a clear reason', () => {
    const m = clone(minimal('ui'));
    m.apiVersion = 2;
    expect(validateManifest(m).ok).toBe(true);
  });
});

describe('validateManifest: slot is optional when there is a sidebarSection (M3-3b)', () => {
  const noSlot = (patch: Json = {}): Json => {
    const m = clone(minimal('ui'));
    delete m.slot;
    return { ...m, ...patch };
  };
  const section = { entry: 's.js', title: 'S', order: 1 };

  it('accepts sidebarSection without slot', () => {
    expect(validateManifest(noSlot({ sidebarSection: section })).ok).toBe(true);
  });

  it('rejects neither slot nor sidebarSection, mentioning both', () => {
    const errors = errorsOf(noSlot());
    expect(errors.some((e) => e.includes('slot') && e.includes('sidebarSection'))).toBe(true);
  });

  it.each([
    ['panel', { panel: 'panel.js' }],
    ['actions', { actions: { click: 'openSidebar' } }],
    ['collapse', { collapse: 'auto' }],
  ])('rejects %s without slot', (field, patch) => {
    const errors = errorsOf(noSlot({ sidebarSection: section, ...patch }));
    expect(errors.some((e) => e.startsWith(`${field}: `) && e.includes('slot'))).toBe(true);
  });

  it('still accepts panel, actions and collapse when slot is present', () => {
    const m = clone(minimal('ui'));
    Object.assign(m, {
      panel: 'panel.js',
      actions: { click: 'openPanel' },
      collapse: 'auto',
      sidebarSection: section,
    });
    expect(validateManifest(m).ok).toBe(true);
  });
});

describe('validateManifest: invalid manifests', () => {
  const ui = () => clone(minimal('ui'));
  const script = () => clone(minimal('script'));
  const withCommand = (patch: Json) => {
    const m = script();
    m.command = { ...(m.command as Json), ...patch };
    return m;
  };
  const withSettings = (properties: Json, extra: Json = {}) => {
    const m = ui();
    m.settings = { type: 'object', properties, ...extra };
    return m;
  };
  const without = (m: Json, key: string) => {
    delete m[key];
    return m;
  };

  const cases: [string, () => unknown, string][] = [
    ['null', () => null, 'manifest: must be an object'],
    ['array', () => [], 'manifest: must be an object'],
    ['string', () => 'x', 'manifest: must be an object'],
    ['missing id', () => without(ui(), 'id'), 'id: is required'],
    ['uppercase id', () => ({ ...ui(), id: 'Bad_ID' }), 'id: must match ^[a-z][a-z0-9-]{1,31}$'],
    ['one-char id', () => ({ ...ui(), id: 'a' }), 'id: must match'],
    ['33-char id', () => ({ ...ui(), id: 'a'.repeat(33) }), 'id: must match'],
    ['numeric id', () => ({ ...ui(), id: 7 }), 'id: must be a string'],
    ['empty name', () => ({ ...ui(), name: '' }), 'name: must not be empty'],
    [
      'two-part version',
      () => ({ ...ui(), version: '1.0' }),
      'version: must be a semantic version',
    ],
    ['string apiVersion', () => ({ ...ui(), apiVersion: '1' }), 'apiVersion: must be an integer'],
    ['zero apiVersion', () => ({ ...ui(), apiVersion: 0 }), 'apiVersion: must be >= 1'],
    [
      'unknown kind',
      () => ({ ...ui(), kind: 'daemon' }),
      'kind: must be one of "script", "stream", "ui"',
    ],
    [
      'unknown slot',
      () => ({ ...ui(), slot: 'top' }),
      'slot: must be one of "left", "center", "right"',
    ],
    ['priority too high', () => ({ ...ui(), priority: 101 }), 'priority: must be <= 100'],
    ['negative priority', () => ({ ...ui(), priority: -1 }), 'priority: must be >= 0'],
    ['fractional priority', () => ({ ...ui(), priority: 1.5 }), 'priority: must be an integer'],
    ['bad collapse', () => ({ ...ui(), collapse: 'always' }), 'collapse: must be one of'],
    ['bad panelMode', () => ({ ...ui(), panelMode: 'modal' }), 'panelMode: must be one of'],
    ['unknown top-level key', () => ({ ...ui(), foo: 1 }), 'foo: unknown property'],
    ['depends not ids', () => ({ ...ui(), depends: ['Bad Id'] }), 'depends[0]: must match'],
    [
      'depends duplicates',
      () => ({ ...ui(), depends: ['a-b', 'a-b'] }),
      'depends: must not contain duplicates',
    ],
    [
      'script without command',
      () => without(script(), 'command'),
      'command: is required for kind "script"',
    ],
    [
      'stream without command',
      () => without(clone(minimal('stream')), 'command'),
      'command: is required for kind "stream"',
    ],
    [
      'script without interval',
      () => {
        const m = script();
        delete (m.command as Json).interval;
        return m;
      },
      'command.interval: is required for kind "script"',
    ],
    [
      'interval below 1000',
      () => withCommand({ interval: 999 }),
      'command.interval: must be >= 1000',
    ],
    [
      'fractional interval',
      () => withCommand({ interval: 1500.5 }),
      'command.interval: must be an integer',
    ],
    ['zero timeout', () => withCommand({ timeoutMs: 0 }), 'command.timeoutMs: must be >= 1'],
    ['empty program', () => withCommand({ program: '' }), 'command.program: must not be empty'],
    ['args not strings', () => withCommand({ args: [1] }), 'command.args[0]: must be a string'],
    [
      'bad output',
      () => withCommand({ output: 'xml' }),
      'command.output: must be one of "json", "text"',
    ],
    ['unknown command key', () => withCommand({ shell: true }), 'command.shell: unknown property'],
    [
      'unknown map key',
      () => withCommand({ map: { bogus: 'x' } }),
      'command.map.bogus: unknown property',
    ],
    [
      'map value not string',
      () => withCommand({ map: { text: 1 } }),
      'command.map.text: must be a string',
    ],
    [
      'progress with surrounding text',
      () => withCommand({ map: { progress: '{data.x}%' } }),
      'command.map.progress: must be a single {data.path} placeholder',
    ],
    [
      'level with literal',
      () => withCommand({ map: { level: '0.5' } }),
      'command.map.level: must be a single {data.path} placeholder',
    ],
    [
      'badge with two placeholders',
      () => withCommand({ map: { badge: '{data.a}{data.b}' } }),
      'command.map.badge: must be a single {data.path} placeholder',
    ],
    ['ui without entry', () => without(ui(), 'entry'), 'entry: is required for kind "ui"'],
    [
      'entry escaping the folder',
      () => ({ ...ui(), entry: '../x.js' }),
      'entry: must be a relative path',
    ],
    ['absolute entry', () => ({ ...ui(), entry: '/x.js' }), 'entry: must be a relative path'],
    [
      'entry with scheme',
      () => ({ ...ui(), entry: 'https://x/y.js' }),
      'entry: must be a relative path',
    ],
    [
      'sidebarSection without title',
      () => ({ ...ui(), sidebarSection: { entry: 's.js', order: 1 } }),
      'sidebarSection.title: is required',
    ],
    [
      'unknown action',
      () => ({ ...ui(), actions: { hover: 'openPanel' } }),
      'actions.hover: unknown property',
    ],
    [
      'bad action target',
      () => ({ ...ui(), actions: { click: 'run' } }),
      'actions.click: must be one of',
    ],
    [
      'exec with both args and argsTemplate',
      () => ({
        ...ui(),
        execs: { x: { program: 'a', args: [], argsTemplate: [], params: {} } },
      }),
      'execs.x.args: unknown property',
    ],
    [
      'exec without args',
      () => ({ ...ui(), execs: { x: { program: 'a' } } }),
      'execs.x.args: is required',
    ],
    [
      'templated exec without params',
      () => ({ ...ui(), execs: { x: { program: 'a', argsTemplate: ['{p}'] } } }),
      'execs.x.params: is required',
    ],
    [
      'bad exec id',
      () => ({ ...ui(), execs: { 'Bad Id': { program: 'a', args: [] } } }),
      'execs.Bad Id: must match',
    ],
    [
      'unknown param type',
      () => ({
        ...ui(),
        execs: { x: { program: 'a', argsTemplate: ['{p}'], params: { p: { type: 'float' } } } },
      }),
      'execs.x.params.p.type: must be one of',
    ],
    [
      'enum param without enum',
      () => ({
        ...ui(),
        execs: { x: { program: 'a', argsTemplate: ['{p}'], params: { p: { type: 'enum' } } } },
      }),
      'execs.x.params.p.enum: is required',
    ],
    [
      'string param without maxLength',
      () => ({
        ...ui(),
        execs: { x: { program: 'a', argsTemplate: ['{p}'], params: { p: { type: 'string' } } } },
      }),
      'execs.x.params.p.maxLength: is required',
    ],
    [
      'string param maxLength 201',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'string', maxLength: 201 } },
          },
        },
      }),
      'execs.x.params.p.maxLength: must be <= 200',
    ],
    [
      'base64 param maxLength 3',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'base64', maxLength: 3 } },
          },
        },
      }),
      'execs.x.params.p.maxLength: must be >= 4',
    ],
    [
      'base64 param maxLength 8001',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'base64', maxLength: 8001 } },
          },
        },
      }),
      'execs.x.params.p.maxLength: must be <= 8000',
    ],
    [
      'min on string param',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'string', maxLength: 5, min: 1 } },
          },
        },
      }),
      'execs.x.params.p.min: only allowed',
    ],
    [
      'max on enum param',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'enum', enum: ['a'], max: 1 } },
          },
        },
      }),
      'execs.x.params.p.max: only allowed',
    ],
    [
      'enum values on integer param',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'integer', enum: ['a'] } },
          },
        },
      }),
      'execs.x.params.p.enum: only allowed',
    ],
    [
      'maxLength on integer param',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'integer', maxLength: 5 } },
          },
        },
      }),
      'execs.x.params.p.maxLength: only allowed',
    ],
    [
      'enum value with shell metacharacter',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'enum', enum: ['a;b'] } },
          },
        },
      }),
      'execs.x.params.p.enum[0]: must match',
    ],
    [
      'stray brace in template',
      () => ({
        ...ui(),
        execs: {
          x: { program: 'a', argsTemplate: ['a{b', '{p}'], params: { p: { type: 'integer' } } },
        },
      }),
      'execs.x.argsTemplate[0]: must contain only literal text',
    ],
    [
      'empty placeholder in template',
      () => ({
        ...ui(),
        execs: {
          x: { program: 'a', argsTemplate: ['{}', '{p}'], params: { p: { type: 'integer' } } },
        },
      }),
      'execs.x.argsTemplate[0]: must contain only literal text',
    ],
    [
      'undeclared placeholder',
      () => ({
        ...ui(),
        execs: {
          x: { program: 'a', argsTemplate: ['{p}', '{q}'], params: { p: { type: 'integer' } } },
        },
      }),
      'execs.x.argsTemplate: placeholder {q} is not declared in params',
    ],
    [
      'unused param',
      () => ({
        ...ui(),
        execs: {
          x: {
            program: 'a',
            argsTemplate: ['{p}'],
            params: { p: { type: 'integer' }, q: { type: 'boolean' } },
          },
        },
      }),
      'execs.x.params.q: is not used in argsTemplate',
    ],
    [
      'httpNative origin missing from http',
      () => ({ ...ui(), permissions: { http: [], httpNative: ['http://127.0.0.1:3876'] } }),
      'permissions.httpNative[0]: must also be listed in permissions.http',
    ],
    [
      'secretFiles for an undeclared secret',
      () => ({ ...ui(), permissions: { secrets: ['a'], secretFiles: { b: ['C:\\t'] } } }),
      'permissions.secretFiles.b: must name a secret declared in permissions.secrets',
    ],
    [
      'secretFiles with a relative path',
      () => ({ ...ui(), permissions: { secrets: ['a'], secretFiles: { a: ['token'] } } }),
      'permissions.secretFiles.a[0]: must be an absolute Windows path',
    ],
    [
      'secretFiles with too many files',
      () => ({
        ...ui(),
        permissions: {
          secrets: ['a'],
          secretFiles: { a: ['C:\\1', 'C:\\2', 'C:\\3', 'C:\\4', 'C:\\5'] },
        },
      }),
      'permissions.secretFiles.a: must list 1 to 4 files',
    ],
    [
      'secretFiles that is not an object',
      () => ({ ...ui(), permissions: { secretFiles: ['C:\\t'] } }),
      'permissions.secretFiles: must be an object',
    ],
    [
      'http origin with path',
      () => ({ ...ui(), permissions: { http: ['http://127.0.0.1:8317/v1'] } }),
      'permissions.http[0]: must be an exact origin',
    ],
    [
      'http origin with trailing slash',
      () => ({ ...ui(), permissions: { http: ['http://127.0.0.1:8317/'] } }),
      'permissions.http[0]: must be an exact origin',
    ],
    [
      'http wildcard origin',
      () => ({ ...ui(), permissions: { http: ['https://*.example.com'] } }),
      'permissions.http[0]: must be an exact origin',
    ],
    [
      'http origin without scheme',
      () => ({ ...ui(), permissions: { http: ['example.com'] } }),
      'permissions.http[0]: must be an exact origin',
    ],
    [
      'http origin with other scheme',
      () => ({ ...ui(), permissions: { http: ['ftp://example.com'] } }),
      'permissions.http[0]: must be an exact origin',
    ],
    [
      'unknown provider',
      () => ({ ...ui(), permissions: { providers: ['gpu'] } }),
      'permissions.providers[0]: must be one of',
    ],
    [
      'bad secret name',
      () => ({ ...ui(), permissions: { secrets: ['Bad Name'] } }),
      'permissions.secrets[0]: must match',
    ],
    [
      'toast not boolean',
      () => ({ ...ui(), permissions: { toast: 'yes' } }),
      'permissions.toast: must be a boolean',
    ],
    [
      'unknown permission',
      () => ({ ...ui(), permissions: { network: true } }),
      'permissions.network: unknown property',
    ],
    [
      'settings not an object type',
      () => ({ ...ui(), settings: { type: 'array', properties: {} } }),
      'settings.type: must be "object"',
    ],
    [
      'settings without properties',
      () => ({ ...ui(), settings: { type: 'object' } }),
      'settings.properties: is required',
    ],
    [
      'setting without default',
      () => withSettings({ a: { type: 'boolean' } }),
      'settings.properties.a.default: is required',
    ],
    [
      'unsupported setting type',
      () => withSettings({ a: { type: 'null', default: null } }),
      'settings.properties.a.type: must be one of',
    ],
    [
      'unsupported keyword',
      () => withSettings({ a: { type: 'string', default: '', format: 'uri' } }),
      'settings.properties.a.format: unknown property',
    ],
    [
      'default of wrong type',
      () => withSettings({ a: { type: 'boolean', default: 'yes' } }),
      'settings.properties.a.default: must be a boolean',
    ],
    [
      'integer default with fraction',
      () => withSettings({ a: { type: 'integer', default: 1.5 } }),
      'settings.properties.a.default: must be an integer',
    ],
    [
      'minimum on a string',
      () => withSettings({ a: { type: 'string', default: '', minimum: 1 } }),
      'settings.properties.a.minimum: unknown property',
    ],
    [
      'enum on an integer',
      () => withSettings({ a: { type: 'integer', default: 1, enum: [1, 2] } }),
      'settings.properties.a.enum: unknown property',
    ],
    [
      'array of numbers',
      () => withSettings({ a: { type: 'array', items: { type: 'number' }, default: [] } }),
      'settings.properties.a.items.type: must be "string"',
    ],
    [
      'array without items',
      () => withSettings({ a: { type: 'array', default: [] } }),
      'settings.properties.a.items: is required',
    ],
    [
      'array default with non-strings',
      () => withSettings({ a: { type: 'array', items: { type: 'string' }, default: [1] } }),
      'settings.properties.a.default[0]: must be a string',
    ],
    [
      'object nested two levels',
      () =>
        withSettings({
          g: {
            type: 'object',
            properties: { h: { type: 'object', properties: {} } },
          },
        }),
      'settings.properties.g.properties.h.type: must be one of',
    ],
    [
      'group without properties',
      () => withSettings({ g: { type: 'object' } }),
      'settings.properties.g.properties: is required',
    ],
    [
      'group leaf without default',
      () => withSettings({ g: { type: 'object', properties: { a: { type: 'boolean' } } } }),
      'settings.properties.g.properties.a.default: is required',
    ],
    [
      'secret name not a string',
      () => withSettings({ a: { type: 'string', default: '', 'x-axi-secret': 1 } }),
      'settings.properties.a.x-axi-secret: must be a string',
    ],
    [
      'secret on a boolean',
      () => withSettings({ a: { type: 'boolean', default: true, 'x-axi-secret': 'k' } }),
      'settings.properties.a.x-axi-secret: unknown property',
    ],
    [
      'secret not declared in permissions',
      () => withSettings({ a: { type: 'string', default: '', 'x-axi-secret': 'my-key' } }),
      'settings.properties.a.x-axi-secret: "my-key" is not declared in permissions.secrets',
    ],
    [
      'secret in a group not declared',
      () => ({
        ...withSettings({
          g: {
            type: 'object',
            properties: { a: { type: 'string', default: '', 'x-axi-secret': 'other' } },
          },
        }),
        permissions: { secrets: ['my-key'] },
      }),
      'settings.properties.g.properties.a.x-axi-secret: "other" is not declared in permissions.secrets',
    ],
    [
      'default outside enum',
      () => withSettings({ a: { type: 'string', default: 'c', enum: ['a', 'b'] } }),
      'settings.properties.a.default: must be one of "a", "b"',
    ],
    [
      'default above maximum',
      () => withSettings({ a: { type: 'integer', default: 9, minimum: 1, maximum: 5 } }),
      'settings.properties.a.default: must be <= 5',
    ],
    [
      'default below minimum',
      () => withSettings({ a: { type: 'number', default: 0, minimum: 1 } }),
      'settings.properties.a.default: must be >= 1',
    ],
    [
      'minimum above maximum',
      () => withSettings({ a: { type: 'integer', default: 3, minimum: 5, maximum: 1 } }),
      'settings.properties.a.minimum: must be <= maximum',
    ],
    [
      'invalid pattern',
      () => withSettings({ a: { type: 'string', default: '', pattern: '(' } }),
      'settings.properties.a.pattern: must be a valid regular expression',
    ],
  ];

  it.each(cases)('rejects %s', (_name, build, expected) => {
    const errors = errorsOf(build());
    expect(errors.some((e) => e.includes(expected))).toBe(true);
    expect(errors.every((e) => /^[^\s:]+[^:]*: /.test(e))).toBe(true);
  });

  it('reports every problem at once, each with its JSON path', () => {
    const errors = errorsOf({ ...ui(), id: 'X', priority: 500, slot: 'nope' });
    expect(errors).toHaveLength(3);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^id: /),
        expect.stringMatching(/^priority: /),
        expect.stringMatching(/^slot: /),
      ]),
    );
  });

  it('declares an x-axi-secret as undeclared when permissions has no secrets at all', () => {
    const errors = errorsOf(
      withSettings({ a: { type: 'string', default: '', 'x-axi-secret': 'my-key' } }),
    );
    expect(errors).toContain(
      'settings.properties.a.x-axi-secret: "my-key" is not declared in permissions.secrets',
    );
  });

  it('accepts an x-axi-secret that is declared in permissions.secrets', () => {
    const m = withSettings({ a: { type: 'string', default: '', 'x-axi-secret': 'my-key' } });
    m.permissions = { secrets: ['my-key'] };
    expect(validateManifest(m).ok).toBe(true);
  });
});

describe('validateSettingsSchema', () => {
  it('accepts the quota settings subset (string, integer, array, nested group, secret)', () => {
    const result = validateSettingsSchema(clone(quota.settings));
    expect(result.ok).toBe(true);
  });

  it('accepts string+enum and number with bounds', () => {
    const result = validateSettingsSchema({
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['a', 'b'], default: 'a', title: 'Mode', description: 'x' },
        ratio: { type: 'number', default: 0.5, minimum: 0, maximum: 1 },
        name: { type: 'string', default: 'x', minLength: 1, maxLength: 5, pattern: '^[a-z]+$' },
      },
      required: ['mode'],
    });
    expect(result.ok).toBe(true);
  });

  it('does not check permissions (that is a manifest-level rule)', () => {
    const result = validateSettingsSchema({
      type: 'object',
      properties: { k: { type: 'string', default: '', 'x-axi-secret': 'whatever' } },
    });
    expect(result.ok).toBe(true);
  });

  it('roots error paths at "settings"', () => {
    const result = validateSettingsSchema({
      type: 'object',
      properties: { a: { type: 'boolean' } },
    });
    expect(result).toEqual({ ok: false, errors: ['settings.properties.a.default: is required'] });
  });

  it.each([
    ['non-object', 'x', 'settings: must be an object'],
    [
      'unknown key',
      { type: 'object', properties: {}, $ref: '#' },
      'settings.$ref: unknown property',
    ],
    [
      'properties not an object',
      { type: 'object', properties: [] },
      'settings.properties: must be an object',
    ],
    [
      'property not an object',
      { type: 'object', properties: { a: 1 } },
      'settings.properties.a: must be an object',
    ],
    [
      'missing type',
      { type: 'object', properties: { a: { default: 1 } } },
      'settings.properties.a.type: is required',
    ],
    [
      'required not strings',
      { type: 'object', properties: {}, required: [1] },
      'settings.required[0]: must be a string',
    ],
    [
      'empty enum',
      { type: 'object', properties: { a: { type: 'string', default: '', enum: [] } } },
      'settings.properties.a.enum: must not be empty',
    ],
    [
      'enum of numbers',
      { type: 'object', properties: { a: { type: 'string', default: '1', enum: [1] } } },
      'settings.properties.a.enum[0]: must be a string',
    ],
    [
      'array items with extra keys',
      {
        type: 'object',
        properties: { a: { type: 'array', default: [], items: { type: 'string', minLength: 1 } } },
      },
      'settings.properties.a.items.minLength: unknown property',
    ],
    [
      'array items not an object',
      { type: 'object', properties: { a: { type: 'array', default: [], items: 1 } } },
      'settings.properties.a.items: must be an object',
    ],
    [
      'default not an array',
      {
        type: 'object',
        properties: { a: { type: 'array', items: { type: 'string' }, default: 1 } },
      },
      'settings.properties.a.default: must be an array',
    ],
    [
      'string default not a string',
      { type: 'object', properties: { a: { type: 'string', default: 1 } } },
      'settings.properties.a.default: must be a string',
    ],
    [
      'number default not a number',
      { type: 'object', properties: { a: { type: 'number', default: 'x' } } },
      'settings.properties.a.default: must be a number',
    ],
    [
      'group with a default',
      { type: 'object', properties: { g: { type: 'object', properties: {}, default: {} } } },
      'settings.properties.g.default: unknown property',
    ],
    [
      'title not a string',
      { type: 'object', properties: { a: { type: 'boolean', default: true, title: 1 } } },
      'settings.properties.a.title: must be a string',
    ],
    [
      'minLength negative',
      { type: 'object', properties: { a: { type: 'string', default: '', minLength: -1 } } },
      'settings.properties.a.minLength: must be >= 0',
    ],
    [
      'minimum not a number',
      { type: 'object', properties: { a: { type: 'integer', default: 1, minimum: 'x' } } },
      'settings.properties.a.minimum: must be a number',
    ],
  ])('rejects %s', (_name, input, expected) => {
    const result = validateSettingsSchema(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain(expected);
  });
});

describe('validateModulesIndex', () => {
  it('accepts a list of module ids (also empty)', () => {
    expect(validateModulesIndex({ modules: ['clock', 'gpu-temp'] })).toEqual({
      ok: true,
      modules: ['clock', 'gpu-temp'],
    });
    expect(validateModulesIndex({ modules: [] }).ok).toBe(true);
  });

  it.each([
    ['non-object', 5, 'modules.json: must be an object'],
    ['missing modules', {}, 'modules: is required'],
    ['modules not an array', { modules: 'clock' }, 'modules: must be an array'],
    ['bad id', { modules: ['Clock'] }, 'modules[0]: must match'],
    ['non-string id', { modules: [1] }, 'modules[0]: must be a string'],
    ['extra key', { modules: [], extra: 1 }, 'extra: unknown property'],
  ])('rejects %s', (_name, input, expected) => {
    const result = validateModulesIndex(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.some((e) => e.includes(expected))).toBe(true);
  });
});
