/**
 * Output contract of `script`/`stream` items (PRD §6.1) and the `output`/`map` templates (§6.1.1, D16).
 *
 * Pure: no I/O, no timers. Templates are substitution-only: `{data.a.b}` and `{data.list.0}` are the
 * only recognised syntax. There is no eval, no expression language and no property access outside
 * own enumerable data (`constructor`, `__proto__`, `length`, string methods... all resolve to "missing").
 *
 * Decisions (documented because the PRD leaves them open):
 * - `progress`/`level` outside 0–1 and a non-integer or negative `badge` are **rejected**, not clamped:
 *   the item goes `muted` and the log gets the error. A producer bug stays visible instead of hidden.
 * - `text` longer than 40 code points is truncated to 39 + `…` (that is the "(elipsis)" in §6.1).
 * - `text` or `icon` must be present as keys; an empty string counts as present.
 */
import type { CommandSpec, ItemOutput, ItemState, MappableField } from '../sdk/types';

export const MAX_TEXT_LENGTH = 40;
export const ITEM_STATES: readonly ItemState[] = [
  'normal',
  'active',
  'warning',
  'critical',
  'muted',
];

/** Fully normalised state the item renderer draws. */
export interface ItemView {
  text: string;
  icon?: string;
  tooltip?: string;
  state: ItemState;
  badge: number;
  hidden: boolean;
  progress?: number;
  level?: number;
  charging: boolean;
  data: Record<string, unknown>;
}

export type ParseResult = { ok: true; view: ItemView } | { ok: false; error: string };
export type MapResult =
  { ok: true; output: Record<string, unknown> } | { ok: false; error: string };

export interface WarnLog {
  warn(message: string): void;
}

const noLog: WarnLog = { warn: () => undefined };

const NUMERIC_FIELDS: ReadonlySet<string> = new Set(['progress', 'level', 'badge']);
const BOOLEAN_FIELDS: ReadonlySet<string> = new Set(['hidden', 'charging']);

/** `{data}` or `{data.seg.seg}`; a segment has no braces, dots or whitespace. */
const PLACEHOLDER = /\{(data(?:\.[^{}.\s]+)*)\}/gu;
const SINGLE_PLACEHOLDER = /^\{(data(?:\.[^{}.\s]+)*)\}$/u;
const INDEX = /^(?:0|[1-9]\d*)$/u;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

type Lookup = { found: true; value: unknown } | { found: false };

/** Walks own data only: object own keys and in-range array indexes. */
function lookup(root: unknown, path: string): Lookup {
  let current: unknown = root;
  for (const segment of path.split('.').slice(1)) {
    if (Array.isArray(current)) {
      const items: unknown[] = current;
      if (!INDEX.test(segment) || Number(segment) >= items.length) return { found: false };
      current = items[Number(segment)];
    } else if (isRecord(current) && Object.hasOwn(current, segment)) {
      current = current[segment];
    } else {
      return { found: false };
    }
  }
  return { found: true, value: current };
}

const isScalar = (v: unknown): v is string | number | boolean =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/**
 * Applies a `command.map` to `data`. Text fields get every placeholder substituted (missing → '' plus
 * one warning per distinct path); `progress`, `level` and `badge` need a single placeholder that
 * resolves to a finite number; `hidden`/`charging` need `true`/`false`.
 */
export function applyMap(
  map: Partial<Record<MappableField, string>>,
  data: unknown,
  log: WarnLog = noLog,
): MapResult {
  const warned = new Set<string>();
  const warnOnce = (path: string, why: string): void => {
    if (warned.has(path)) return;
    warned.add(path);
    log.warn(`map: ${path} ${why}; using an empty value`);
  };
  const resolve = (path: string): string | number | boolean | null | undefined => {
    const found = lookup(data, path);
    if (!found.found) {
      warnOnce(path, 'does not exist');
      return undefined;
    }
    if (found.value !== null && !isScalar(found.value)) {
      warnOnce(path, 'is not a scalar');
      return undefined;
    }
    return found.value;
  };
  const substitute = (template: string): string =>
    template.replace(PLACEHOLDER, (_all, path: string) => {
      const value = resolve(path);
      return value === undefined || value === null ? '' : String(value);
    });

  const output: Record<string, unknown> = {};
  for (const [field, template] of Object.entries(map)) {
    if (template === undefined) continue;
    if (NUMERIC_FIELDS.has(field)) {
      const path = SINGLE_PLACEHOLDER.exec(template)?.[1];
      if (path === undefined) {
        return {
          ok: false,
          error: `${field}: template must be a single {data.…} placeholder, got "${template}"`,
        };
      }
      const value = resolve(path);
      const n =
        typeof value === 'number'
          ? value
          : typeof value === 'string' && value.trim() !== ''
            ? Number(value)
            : Number.NaN;
      if (!Number.isFinite(n)) {
        return { ok: false, error: `${field}: {${path}} is not a finite number` };
      }
      output[field] = n;
    } else if (BOOLEAN_FIELDS.has(field)) {
      const text = substitute(template).trim();
      if (text !== 'true' && text !== 'false') {
        return { ok: false, error: `${field}: template must produce true or false, got "${text}"` };
      }
      output[field] = text === 'true';
    } else {
      output[field] = substitute(template);
    }
  }
  return { ok: true, output };
}

function truncate(text: string): string {
  const points = [...text];
  return points.length <= MAX_TEXT_LENGTH
    ? text
    : `${points.slice(0, MAX_TEXT_LENGTH - 1).join('')}…`;
}

/** Validates an already-parsed output object against §6.1 and fills defaults. */
export function validateOutput(raw: Record<string, unknown>): ParseResult {
  const errors: string[] = [];
  const optionalString = (key: 'text' | 'icon' | 'tooltip'): string | undefined => {
    const v = raw[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'string') errors.push(`${key}: must be a string`);
    else return v;
    return undefined;
  };
  const unit = (key: 'progress' | 'level'): number | undefined => {
    const v = raw[key];
    if (v === undefined) return undefined;
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1) return v;
    errors.push(`${key}: must be a number between 0 and 1`);
    return undefined;
  };
  const flag = (key: 'hidden' | 'charging'): boolean => {
    const v = raw[key];
    if (v === undefined) return false;
    if (typeof v === 'boolean') return v;
    errors.push(`${key}: must be a boolean`);
    return false;
  };

  const text = optionalString('text');
  const icon = optionalString('icon');
  const tooltip = optionalString('tooltip');
  if (raw.text === undefined && raw.icon === undefined) errors.push('must include text or icon');

  let state: ItemState = 'normal';
  if (raw.state !== undefined) {
    if (ITEM_STATES.includes(raw.state as ItemState)) state = raw.state as ItemState;
    else errors.push(`state: must be one of ${ITEM_STATES.join(', ')}`);
  }

  let badge = 0;
  if (raw.badge !== undefined) {
    if (typeof raw.badge === 'number' && Number.isInteger(raw.badge) && raw.badge >= 0) {
      badge = raw.badge;
    } else errors.push('badge: must be an integer >= 0');
  }

  let data: Record<string, unknown> = {};
  if (raw.data !== undefined) {
    if (isRecord(raw.data)) data = raw.data;
    else errors.push('data: must be an object');
  }

  const hidden = flag('hidden');
  const charging = flag('charging');
  const progress = unit('progress');
  const level = unit('level');
  if (errors.length > 0) return { ok: false, error: errors.join('; ') };

  const view: ItemView = { text: truncate(text ?? ''), state, badge, hidden, charging, data };
  if (icon !== undefined) view.icon = icon;
  if (tooltip !== undefined) view.tooltip = tooltip;
  if (progress !== undefined) view.progress = progress;
  if (level !== undefined) view.level = level;
  return { ok: true, view };
}

/** Turns a command's stdout into an item view. Never throws. */
export function parseOutput(
  stdout: string,
  command: Pick<CommandSpec, 'output' | 'map'>,
  log: WarnLog = noLog,
): ParseResult {
  const body = stdout.replace(/^\uFEFF/u, '').trim();
  if (body === '') return { ok: false, error: 'empty output' };

  let data: unknown;
  if (command.output === 'text') {
    data = { text: body };
  } else {
    try {
      data = JSON.parse(body);
    } catch (error) {
      return {
        ok: false,
        error: `invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (!isRecord(data)) return { ok: false, error: 'output must be a JSON object' };
  }

  if (command.map) {
    const mapped = applyMap(command.map, data, log);
    return mapped.ok ? validateOutput(mapped.output) : mapped;
  }
  // Without map, `text` output shows the text; `json` output is the contract itself.
  return validateOutput(data as Record<string, unknown>);
}

/** What an item shows before its first successful run. */
export function initialView(icon?: string): ItemView {
  const view: ItemView = {
    text: icon === undefined ? '—' : '',
    state: 'muted',
    badge: 0,
    hidden: false,
    charging: false,
    data: {},
  };
  if (icon !== undefined) view.icon = icon;
  return view;
}

/** Last valid state, dimmed: used after a failed run (PRD §6.2). */
export const mutedView = (last: ItemView): ItemView => ({ ...last, state: 'muted' });

export type { ItemOutput };
