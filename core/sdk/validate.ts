/**
 * Dependency-free validator for module manifests and settings schemas (PRD §5.1, §7.3).
 *
 * It mirrors `schemas/manifest.schema.json` and `schemas/settings.schema.json` (checked by
 * `parity.test.ts` against Ajv, which is a dev-only dependency and never ships in `dist/`)
 * and adds the cross-field rules JSON Schema cannot express:
 * - `settings` defaults inside their `enum`/`minimum`/`maximum`, `minimum <= maximum`,
 *   `pattern` is a valid regular expression;
 * - every `x-axi-secret` name is declared in `permissions.secrets`.
 *
 * Errors are human-readable and prefixed with a JSON path, e.g. `command.interval: must be >= 1000`.
 */
import type { Manifest, SettingsSchema } from './types';

export type ManifestResult = { ok: true; manifest: Manifest } | { ok: false; errors: string[] };
export type IndexResult = { ok: true; modules: string[] } | { ok: false; errors: string[] };
export type SettingsResult =
  { ok: true; settings: SettingsSchema } | { ok: false; errors: string[] };

type Obj = Record<string, unknown>;

const ID_PATTERN = /^[a-z][a-z0-9-]{1,31}$/u;
const SECRET_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
/** `C:\…` or `%VAR%\…`, no quotes or line breaks, up to 260 characters. */
const SECRET_FILE_PATTERN = /^(?:[A-Za-z]:|%[A-Za-z_][A-Za-z0-9_]*%)\\[^"<>|?*\n\r\t]{1,255}$/u;
const SECRET_FILES_MAX = 4;
const EXEC_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u;
const PARAM_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/u;
const SEMVER_PATTERN =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/u;
const ORIGIN_PATTERN = /^https?:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/u;
const RELATIVE_PATH_PATTERN =
  /^(?!\/)(?![A-Za-z][A-Za-z0-9+.-]*:)(?!.*\\)(?!(.*\/)?\.\.(\/|$)).+$/u;
const ACTION_TARGET_PATTERN = /^(openPanel|openSidebar|exec:[a-z][a-z0-9-]{0,31}|glazewm:.+)$/u;
const NUMERIC_PLACEHOLDER_PATTERN = /^\{data\.[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*\}$/u;

const KINDS = ['script', 'stream', 'ui'] as const;
const SLOTS = ['left', 'center', 'right'] as const;
const COLLAPSE = ['never', 'auto'] as const;
const PANEL_MODES = ['popover', 'sidebar', 'user'] as const;
const OUTPUTS = ['json', 'text'] as const;
const TEMPLATE_ELEMENT_PATTERN = /^(?:[^{}]|\{[A-Za-z][A-Za-z0-9_]*\})*$/u;
const PLACEHOLDER_PATTERN = /\{([A-Za-z][A-Za-z0-9_]*)\}/gu;
const ENUM_VALUE_PATTERN = /^[A-Za-z0-9 ._:/=-]{1,200}$/u;
const PARAM_TYPES = ['string', 'integer', 'boolean', 'enum', 'base64'] as const;
const PROVIDERS = [
  'audio',
  'battery',
  'cpu',
  'date',
  'disk',
  'glazewm',
  'host',
  'ip',
  'keyboard',
  'media',
  'memory',
  'network',
  'spectrum',
  'systray',
  'weather',
] as const;
const ACTIONS = ['click', 'rightClick', 'middleClick', 'scrollUp', 'scrollDown'] as const;
const FREE_MAP_FIELDS = ['text', 'icon', 'tooltip', 'state', 'hidden', 'charging'] as const;
const NUMERIC_MAP_FIELDS = ['badge', 'progress', 'level'] as const;

const MANIFEST_KEYS = [
  'id',
  'name',
  'version',
  'apiVersion',
  'kind',
  'description',
  'depends',
  'slot',
  'priority',
  'collapse',
  'icon',
  'command',
  'entry',
  'panel',
  'panelMode',
  'sidebarSection',
  'stage',
  'actions',
  'execs',
  'permissions',
  'settings',
];

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const join = (path: string, key: string): string => (path ? `${path}.${key}` : key);
const quoted = (values: readonly unknown[]): string =>
  values.map((v) => JSON.stringify(v)).join(', ');

/** Collects errors for one validation run. */
class Collector {
  readonly errors: string[] = [];

  add(path: string, message: string): void {
    this.errors.push(`${path}: ${message}`);
  }

  /** Reports every key of `obj` that is not in `allowed`. */
  knownKeys(obj: Obj, allowed: readonly string[], path: string): void {
    for (const key of Object.keys(obj)) {
      if (!allowed.includes(key)) this.add(join(path, key), 'unknown property');
    }
  }

  /** Returns true (and reports) when `obj[key]` is missing. */
  missing(obj: Obj, key: string, path: string, context = ''): boolean {
    if (key in obj && obj[key] !== undefined) return false;
    this.add(join(path, key), `is required${context}`);
    return true;
  }

  string(value: unknown, path: string, opts: { nonEmpty?: boolean } = {}): value is string {
    if (typeof value !== 'string') {
      this.add(path, 'must be a string');
      return false;
    }
    if (opts.nonEmpty && value === '') {
      this.add(path, 'must not be empty');
      return false;
    }
    return true;
  }

  matches(value: unknown, pattern: RegExp, path: string, hint = ''): value is string {
    if (!this.string(value, path)) return false;
    if (!pattern.test(value)) {
      this.add(path, hint ? `must be ${hint}` : `must match ${pattern.source}`);
      return false;
    }
    return true;
  }

  integer(value: unknown, path: string, min?: number, max?: number): value is number {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      this.add(path, 'must be an integer');
      return false;
    }
    return this.bounds(value, path, min, max);
  }

  number(value: unknown, path: string): value is number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      this.add(path, 'must be a number');
      return false;
    }
    return true;
  }

  bounds(value: number, path: string, min?: number, max?: number): boolean {
    if (min !== undefined && value < min) {
      this.add(path, `must be >= ${min}`);
      return false;
    }
    if (max !== undefined && value > max) {
      this.add(path, `must be <= ${max}`);
      return false;
    }
    return true;
  }

  oneOf<T extends string>(value: unknown, allowed: readonly T[], path: string): value is T {
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
      this.add(path, `must be one of ${quoted(allowed)}`);
      return false;
    }
    return true;
  }

  boolean(value: unknown, path: string): value is boolean {
    if (typeof value !== 'boolean') {
      this.add(path, 'must be a boolean');
      return false;
    }
    return true;
  }

  object(value: unknown, path: string): value is Obj {
    if (!isObject(value)) {
      this.add(path, 'must be an object');
      return false;
    }
    return true;
  }

  array(value: unknown, path: string): value is unknown[] {
    if (!Array.isArray(value)) {
      this.add(path, 'must be an array');
      return false;
    }
    return true;
  }

  /** Array whose items are strings (optionally matching `pattern`). */
  stringArray(
    value: unknown,
    path: string,
    item: (v: unknown, p: string) => void = (v, p) => this.string(v, p),
  ): void {
    if (!this.array(value, path)) return;
    value.forEach((v, i) => {
      item(v, `${path}[${i}]`);
    });
  }
}

interface SecretRef {
  path: string;
  name: string;
}

// ---------------------------------------------------------------- settings

const PROPERTY_TYPES = ['boolean', 'string', 'number', 'integer', 'array', 'object'] as const;
const LEAF_TYPES = ['boolean', 'string', 'number', 'integer', 'array'] as const;
const COMMON_KEYS = ['type', 'title', 'description'];
const KEYS_BY_TYPE: Record<(typeof PROPERTY_TYPES)[number], string[]> = {
  boolean: [...COMMON_KEYS, 'default'],
  string: [...COMMON_KEYS, 'default', 'enum', 'minLength', 'maxLength', 'pattern', 'x-axi-secret'],
  number: [...COMMON_KEYS, 'default', 'minimum', 'maximum'],
  integer: [...COMMON_KEYS, 'default', 'minimum', 'maximum'],
  array: [...COMMON_KEYS, 'default', 'items'],
  object: [...COMMON_KEYS, 'properties'],
};

function checkDefault(c: Collector, prop: Obj, type: string, path: string): void {
  const at = join(path, 'default');
  if (c.missing(prop, 'default', path)) return;
  const value = prop.default;
  switch (type) {
    case 'boolean':
      c.boolean(value, at);
      break;
    case 'string': {
      if (!c.string(value, at)) break;
      const allowed = prop.enum;
      if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(value)) {
        c.add(at, `must be one of ${quoted(allowed)}`);
      }
      break;
    }
    case 'number':
    case 'integer': {
      const ok = type === 'integer' ? c.integer(value, at) : c.number(value, at);
      if (!ok) break;
      const min = typeof prop.minimum === 'number' ? prop.minimum : undefined;
      const max = typeof prop.maximum === 'number' ? prop.maximum : undefined;
      c.bounds(value as number, at, min, max);
      break;
    }
    default:
      c.stringArray(value, at);
  }
}

function checkStringKeywords(c: Collector, prop: Obj, path: string, secrets: SecretRef[]): void {
  if ('enum' in prop) {
    const at = join(path, 'enum');
    if (c.array(prop.enum, at)) {
      if (prop.enum.length === 0) c.add(at, 'must not be empty');
      prop.enum.forEach((v, i) => c.string(v, `${at}[${i}]`));
    }
  }
  if ('minLength' in prop) c.integer(prop.minLength, join(path, 'minLength'), 0);
  if ('maxLength' in prop) c.integer(prop.maxLength, join(path, 'maxLength'), 0);
  if ('pattern' in prop && c.string(prop.pattern, join(path, 'pattern'))) {
    try {
      new RegExp(prop.pattern, 'u');
    } catch {
      c.add(join(path, 'pattern'), 'must be a valid regular expression');
    }
  }
  if ('x-axi-secret' in prop) {
    const at = join(path, 'x-axi-secret');
    if (c.matches(prop['x-axi-secret'], SECRET_PATTERN, at)) {
      secrets.push({ path: at, name: prop['x-axi-secret'] });
    }
  }
}

function checkNumberKeywords(c: Collector, prop: Obj, path: string): void {
  const min =
    'minimum' in prop && c.number(prop.minimum, join(path, 'minimum')) ? prop.minimum : undefined;
  const max =
    'maximum' in prop && c.number(prop.maximum, join(path, 'maximum')) ? prop.maximum : undefined;
  if (min !== undefined && max !== undefined && min > max) {
    c.add(join(path, 'minimum'), 'must be <= maximum');
  }
}

function checkItems(c: Collector, prop: Obj, path: string): void {
  if (c.missing(prop, 'items', path)) return;
  const at = join(path, 'items');
  if (!c.object(prop.items, at)) return;
  c.knownKeys(prop.items, COMMON_KEYS, at);
  if (c.missing(prop.items, 'type', at)) return;
  if (prop.items.type !== 'string') c.add(join(at, 'type'), 'must be "string"');
  if ('title' in prop.items) c.string(prop.items.title, join(at, 'title'));
  if ('description' in prop.items) c.string(prop.items.description, join(at, 'description'));
}

function checkProperty(
  c: Collector,
  prop: unknown,
  path: string,
  allowGroup: boolean,
  secrets: SecretRef[],
): void {
  if (!c.object(prop, path)) return;
  if (c.missing(prop, 'type', path)) return;
  const allowedTypes = allowGroup ? PROPERTY_TYPES : LEAF_TYPES;
  if (!c.oneOf(prop.type, allowedTypes, join(path, 'type'))) return;
  const type = prop.type;
  c.knownKeys(prop, KEYS_BY_TYPE[type], path);
  if ('title' in prop) c.string(prop.title, join(path, 'title'));
  if ('description' in prop) c.string(prop.description, join(path, 'description'));

  if (type === 'object') {
    checkProperties(c, prop, path, false, secrets);
    return;
  }
  checkDefault(c, prop, type, path);
  if (type === 'string') checkStringKeywords(c, prop, path, secrets);
  else if (type === 'number' || type === 'integer') checkNumberKeywords(c, prop, path);
  else if (type === 'array') checkItems(c, prop, path);
}

function checkProperties(
  c: Collector,
  owner: Obj,
  path: string,
  allowGroup: boolean,
  secrets: SecretRef[],
): void {
  if (c.missing(owner, 'properties', path)) return;
  const at = join(path, 'properties');
  if (!c.object(owner.properties, at)) return;
  for (const [key, prop] of Object.entries(owner.properties)) {
    checkProperty(c, prop, join(at, key), allowGroup, secrets);
  }
}

function checkSettings(c: Collector, settings: unknown, path: string, secrets: SecretRef[]): void {
  if (!c.object(settings, path)) return;
  c.knownKeys(settings, ['type', 'properties', 'required'], path);
  if (c.missing(settings, 'type', path)) return;
  if (settings.type !== 'object') c.add(join(path, 'type'), 'must be "object"');
  checkProperties(c, settings, path, true, secrets);
  if ('required' in settings) c.stringArray(settings.required, join(path, 'required'));
}

/**
 * Validates the supported JSON Schema subset for module settings (PRD §7.3).
 * Error paths are rooted at `settings`. Permissions are not checked here.
 */
export function validateSettingsSchema(x: unknown): SettingsResult {
  const c = new Collector();
  checkSettings(c, x, 'settings', []);
  return c.errors.length > 0
    ? { ok: false, errors: c.errors }
    : { ok: true, settings: x as SettingsSchema };
}

// ---------------------------------------------------------------- manifest

function checkCommand(c: Collector, command: unknown, kind: string | undefined): void {
  const path = 'command';
  if (!c.object(command, path)) return;
  c.knownKeys(command, ['program', 'args', 'interval', 'timeoutMs', 'cwd', 'output', 'map'], path);
  if (!c.missing(command, 'program', path))
    c.string(command.program, 'command.program', { nonEmpty: true });
  if (!c.missing(command, 'args', path)) c.stringArray(command.args, 'command.args');
  if ('interval' in command) c.integer(command.interval, 'command.interval', 1000);
  else if (kind === 'script') c.add('command.interval', 'is required for kind "script"');
  if ('timeoutMs' in command) c.integer(command.timeoutMs, 'command.timeoutMs', 1);
  if ('cwd' in command) c.string(command.cwd, 'command.cwd', { nonEmpty: true });
  if ('output' in command) c.oneOf(command.output, OUTPUTS, 'command.output');
  if ('map' in command) checkMap(c, command.map);
}

function checkMap(c: Collector, map: unknown): void {
  const path = 'command.map';
  if (!c.object(map, path)) return;
  c.knownKeys(map, [...FREE_MAP_FIELDS, ...NUMERIC_MAP_FIELDS], path);
  for (const [field, template] of Object.entries(map)) {
    const at = join(path, field);
    if (
      !(FREE_MAP_FIELDS as readonly string[]).includes(field) &&
      !(NUMERIC_MAP_FIELDS as readonly string[]).includes(field)
    ) {
      continue; // already reported as unknown
    }
    if (!c.string(template, at)) continue;
    if (
      (NUMERIC_MAP_FIELDS as readonly string[]).includes(field) &&
      !NUMERIC_PLACEHOLDER_PATTERN.test(template)
    ) {
      c.add(at, 'must be a single {data.path} placeholder');
    }
  }
}

function checkExecs(c: Collector, execs: unknown): void {
  if (!c.object(execs, 'execs')) return;
  for (const [id, exec] of Object.entries(execs)) {
    const path = join('execs', id);
    if (!EXEC_ID_PATTERN.test(id)) c.add(path, `must match ${EXEC_ID_PATTERN.source}`);
    if (!c.object(exec, path)) continue;
    const templated = 'argsTemplate' in exec || 'params' in exec;
    c.knownKeys(
      exec,
      templated ? ['program', 'argsTemplate', 'params'] : ['program', 'args'],
      path,
    );
    if (!c.missing(exec, 'program', path))
      c.string(exec.program, join(path, 'program'), { nonEmpty: true });
    if (!templated) {
      if (!c.missing(exec, 'args', path)) c.stringArray(exec.args, join(path, 'args'));
      continue;
    }
    const template = exec.argsTemplate;
    const before = c.errors.length;
    if (!c.missing(exec, 'argsTemplate', path)) {
      c.stringArray(template, join(path, 'argsTemplate'), (v, p) => {
        if (!c.string(v, p)) return;
        if (!TEMPLATE_ELEMENT_PATTERN.test(v)) {
          c.add(p, 'must contain only literal text and {name} placeholders');
        }
      });
    }
    const templateOk = c.errors.length === before && Array.isArray(template);
    if (c.missing(exec, 'params', path)) continue;
    checkParams(c, exec.params, join(path, 'params'));
    // Semantic check (JSON Schema cannot express it): placeholders <-> params, both directions.
    if (templateOk && isObject(exec.params)) {
      checkPlaceholders(c, template as string[], Object.keys(exec.params), path);
    }
  }
}

function checkPlaceholders(
  c: Collector,
  template: string[],
  declared: string[],
  path: string,
): void {
  const used = new Set<string>();
  for (const element of template) {
    for (const m of element.matchAll(PLACEHOLDER_PATTERN)) used.add(m[1]!);
  }
  for (const name of used) {
    if (!declared.includes(name)) {
      c.add(join(path, 'argsTemplate'), `placeholder {${name}} is not declared in params`);
    }
  }
  for (const name of declared) {
    if (!used.has(name)) c.add(join(join(path, 'params'), name), 'is not used in argsTemplate');
  }
}

const KEYS_ALLOWED_BY_TYPE: Record<string, readonly string[]> = {
  string: ['maxLength'],
  integer: ['min', 'max'],
  boolean: [],
  enum: ['enum'],
  base64: ['maxLength'],
};

function checkParams(c: Collector, params: unknown, path: string): void {
  if (!c.object(params, path)) return;
  for (const [name, param] of Object.entries(params)) {
    const at = join(path, name);
    if (!PARAM_NAME_PATTERN.test(name)) c.add(at, `must match ${PARAM_NAME_PATTERN.source}`);
    if (!c.object(param, at)) continue;
    c.knownKeys(param, ['type', 'enum', 'min', 'max', 'maxLength'], at);
    if (c.missing(param, 'type', at)) continue;
    const typeOk = c.oneOf(param.type, PARAM_TYPES, join(at, 'type'));
    const type = typeOk ? (param.type as string) : undefined;
    if (type) {
      for (const key of ['enum', 'min', 'max', 'maxLength']) {
        if (key in param && !KEYS_ALLOWED_BY_TYPE[type]?.includes(key)) {
          c.add(
            join(at, key),
            `only allowed when type is ${key === 'enum' ? 'enum' : key === 'maxLength' ? 'string or base64' : 'integer'}`,
          );
        }
      }
    }
    if ('enum' in param) {
      const enumAt = join(at, 'enum');
      if (c.array(param.enum, enumAt)) {
        if (param.enum.length === 0) c.add(enumAt, 'must not be empty');
        param.enum.forEach((v, i) => c.matches(v, ENUM_VALUE_PATTERN, `${enumAt}[${i}]`));
      }
    } else if (type === 'enum') {
      c.add(join(at, 'enum'), 'is required when type is "enum"');
    }
    if ('min' in param) c.integer(param.min, join(at, 'min'));
    if ('max' in param) c.integer(param.max, join(at, 'max'));
    if ('maxLength' in param) {
      // base64 regex is `{4,max}`: a max below 4 would be an invalid range.
      const [lo, cap] = type === 'base64' ? [4, 8000] : [1, 200];
      c.integer(param.maxLength, join(at, 'maxLength'), lo, cap);
    } else if (type === 'string') {
      c.add(join(at, 'maxLength'), 'is required when type is "string"');
    }
  }
}

function checkPermissions(c: Collector, permissions: unknown): string[] {
  const path = 'permissions';
  const declaredSecrets: string[] = [];
  if (!c.object(permissions, path)) return declaredSecrets;
  c.knownKeys(
    permissions,
    ['shell', 'providers', 'http', 'httpNative', 'secrets', 'secretFiles', 'toast'],
    path,
  );
  if ('shell' in permissions) {
    c.stringArray(permissions.shell, 'permissions.shell', (v, p) =>
      c.string(v, p, { nonEmpty: true }),
    );
  }
  if ('providers' in permissions) {
    c.stringArray(permissions.providers, 'permissions.providers', (v, p) =>
      c.oneOf(v, PROVIDERS, p),
    );
  }
  if ('http' in permissions) {
    c.stringArray(permissions.http, 'permissions.http', (v, p) =>
      c.matches(
        v,
        ORIGIN_PATTERN,
        p,
        'an exact origin (http(s)://host[:port], no path, no wildcard)',
      ),
    );
  }
  if ('secrets' in permissions) {
    c.stringArray(permissions.secrets, 'permissions.secrets', (v, p) => {
      if (c.matches(v, SECRET_PATTERN, p)) declaredSecrets.push(v);
    });
  }
  if ('httpNative' in permissions) {
    const http = Array.isArray(permissions.http) ? (permissions.http as unknown[]) : [];
    c.stringArray(permissions.httpNative, 'permissions.httpNative', (v, p) => {
      if (!c.matches(v, ORIGIN_PATTERN, p, 'an exact origin (http(s)://host[:port])')) return;
      if (!http.includes(v)) c.add(p, 'must also be listed in permissions.http');
    });
  }
  if ('secretFiles' in permissions) checkSecretFiles(c, permissions.secretFiles, declaredSecrets);
  if ('toast' in permissions) c.boolean(permissions.toast, 'permissions.toast');
  return declaredSecrets;
}

/** `permissions.secretFiles`: per declared secret, 1–4 absolute Windows paths (`%VAR%` allowed) read by the helper. */
function checkSecretFiles(c: Collector, value: unknown, declared: readonly string[]): void {
  const path = 'permissions.secretFiles';
  if (!c.object(value, path)) return;
  for (const [name, files] of Object.entries(value)) {
    const at = `${path}.${name}`;
    if (!declared.includes(name)) c.add(at, 'must name a secret declared in permissions.secrets');
    if (!c.array(files, at)) continue;
    if (files.length < 1 || files.length > SECRET_FILES_MAX) {
      c.add(at, `must list 1 to ${String(SECRET_FILES_MAX)} files`);
    }
    files.forEach((f, i) => {
      c.matches(
        f,
        SECRET_FILE_PATTERN,
        `${at}[${String(i)}]`,
        'an absolute Windows path (%VAR% allowed)',
      );
    });
  }
}

function checkSidebarSection(c: Collector, section: unknown): void {
  const path = 'sidebarSection';
  if (!c.object(section, path)) return;
  c.knownKeys(section, ['entry', 'title', 'order'], path);
  if (!c.missing(section, 'entry', path))
    checkRelativePath(c, section.entry, 'sidebarSection.entry');
  if (!c.missing(section, 'title', path))
    c.string(section.title, 'sidebarSection.title', { nonEmpty: true });
  if (!c.missing(section, 'order', path)) c.integer(section.order, 'sidebarSection.order');
}

function checkRelativePath(c: Collector, value: unknown, path: string): void {
  if (!c.string(value, path)) return;
  if (!RELATIVE_PATH_PATTERN.test(value)) {
    c.add(path, 'must be a relative path inside the module folder');
  }
}

function checkActions(c: Collector, actions: unknown): void {
  if (!c.object(actions, 'actions')) return;
  c.knownKeys(actions, ACTIONS, 'actions');
  for (const [name, target] of Object.entries(actions)) {
    if (!(ACTIONS as readonly string[]).includes(name)) continue;
    const at = join('actions', name);
    if (c.string(target, at) && !ACTION_TARGET_PATTERN.test(target)) {
      c.add(at, 'must be one of openPanel, openSidebar, exec:<id>, glazewm:<command>');
    }
  }
}

function checkDepends(c: Collector, depends: unknown): void {
  if (!c.array(depends, 'depends')) return;
  depends.forEach((v, i) => c.matches(v, ID_PATTERN, `depends[${i}]`));
  const strings = depends.filter((v): v is string => typeof v === 'string');
  if (new Set(strings).size !== strings.length) c.add('depends', 'must not contain duplicates');
}

/**
 * Validates an unknown value as a module manifest (PRD §5.1) including the cross-field rules.
 * Reports every problem at once; each message starts with its JSON path.
 */
export function validateManifest(x: unknown): ManifestResult {
  const c = new Collector();
  if (!isObject(x)) {
    c.add('manifest', 'must be an object');
    return { ok: false, errors: c.errors };
  }
  c.knownKeys(x, MANIFEST_KEYS, '');

  if (!c.missing(x, 'id', '')) c.matches(x.id, ID_PATTERN, 'id');
  if (!c.missing(x, 'name', '')) c.string(x.name, 'name', { nonEmpty: true });
  if (!c.missing(x, 'version', ''))
    c.matches(x.version, SEMVER_PATTERN, 'version', 'a semantic version (MAJOR.MINOR.PATCH)');
  if (!c.missing(x, 'apiVersion', '')) c.integer(x.apiVersion, 'apiVersion', 1);
  const kindOk = !c.missing(x, 'kind', '') && c.oneOf(x.kind, KINDS, 'kind');
  const hasSlot = x.slot !== undefined;
  if (hasSlot) c.oneOf(x.slot, SLOTS, 'slot');
  else if (x.sidebarSection === undefined)
    c.add('slot', 'is required unless the module declares a sidebarSection');
  else {
    for (const field of ['panel', 'actions', 'collapse']) {
      if (x[field] !== undefined) c.add(field, 'requires slot (a module without slot has no chip)');
    }
  }

  if ('description' in x) c.string(x.description, 'description');
  if ('depends' in x) checkDepends(c, x.depends);
  if ('priority' in x) c.integer(x.priority, 'priority', 0, 100);
  if ('collapse' in x) c.oneOf(x.collapse, COLLAPSE, 'collapse');
  if ('icon' in x) c.string(x.icon, 'icon', { nonEmpty: true });
  if ('entry' in x) checkRelativePath(c, x.entry, 'entry');
  if ('panel' in x) checkRelativePath(c, x.panel, 'panel');
  if ('stage' in x) checkRelativePath(c, x.stage, 'stage');
  if ('panelMode' in x) c.oneOf(x.panelMode, PANEL_MODES, 'panelMode');
  if ('sidebarSection' in x) checkSidebarSection(c, x.sidebarSection);
  if ('actions' in x) checkActions(c, x.actions);
  if ('execs' in x) checkExecs(c, x.execs);

  const kind = kindOk ? (x.kind as string) : undefined;
  if ('command' in x) checkCommand(c, x.command, kind);
  else if (kind === 'script' || kind === 'stream')
    c.add('command', `is required for kind "${kind}"`);
  if (kind === 'ui') c.missing(x, 'entry', '', ' for kind "ui"');

  const declaredSecrets = 'permissions' in x ? checkPermissions(c, x.permissions) : [];
  if ('settings' in x) {
    const secrets: SecretRef[] = [];
    checkSettings(c, x.settings, 'settings', secrets);
    for (const { path, name } of secrets) {
      if (!declaredSecrets.includes(name)) {
        c.add(path, `"${name}" is not declared in permissions.secrets`);
      }
    }
  }

  return c.errors.length > 0
    ? { ok: false, errors: c.errors }
    : { ok: true, manifest: x as unknown as Manifest };
}

/**
 * Validates the `modules/modules.json` index: `{ "modules": ["<id>", ...] }`.
 * Mirrors `schemas/modules-index.schema.json`.
 */
export function validateModulesIndex(x: unknown): IndexResult {
  const c = new Collector();
  if (!isObject(x)) {
    c.add('modules.json', 'must be an object');
    return { ok: false, errors: c.errors };
  }
  c.knownKeys(x, ['modules'], '');
  if (!c.missing(x, 'modules', '')) {
    c.stringArray(x.modules, 'modules', (v, p) => c.matches(v, ID_PATTERN, p));
  }
  return c.errors.length > 0
    ? { ok: false, errors: c.errors }
    : { ok: true, modules: x.modules as string[] };
}
