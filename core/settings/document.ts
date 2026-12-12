/**
 * Settings document (PRD §7.1, §7.4): pure normalization of `user/settings.json` against the core
 * defaults and the module manifests' schemas. No I/O, never mutates its input.
 */
import type { Manifest, SettingsProperty } from '../sdk/types';
import { defaultsFromSchema } from '../slots/context';

export interface LayoutSettings {
  left?: string[];
  center?: string[];
  right?: string[];
}

export interface CoreSettings {
  theme: string;
  height: number;
  layout: LayoutSettings;
  disabled: string[];
  sidebar: {
    width: number;
    sections: { order: string[]; hidden: string[]; collapsed: string[] };
  };
  animations: string;
}

/** `{ _version, ...values }` per module id. */
export type ModuleEntry = Record<string, unknown>;

export interface SettingsDocument {
  schemaVersion: 1;
  core: CoreSettings;
  modules: Record<string, ModuleEntry>;
}

export type SettingsManifest = Pick<Manifest, 'id' | 'version' | 'settings'>;

export interface NormalizeResult {
  doc: SettingsDocument;
  migrated: string[];
  repaired: boolean;
}

export const CORE_DEFAULTS: CoreSettings = {
  theme: 'aurora',
  height: 32,
  layout: {},
  disabled: [],
  sidebar: { width: 400, sections: { order: [], hidden: [], collapsed: [] } },
  animations: 'interaction',
};

const CORE_KEYS = ['theme', 'height', 'layout', 'disabled', 'sidebar', 'animations'];
const LAYOUT_SIDES = ['left', 'center', 'right'] as const;
const MIN_WIDTH = 320;
const MAX_WIDTH = 560;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeCore(raw: unknown): { core: CoreSettings; repaired: boolean } {
  if (!isRecord(raw)) return { core: structuredClone(CORE_DEFAULTS), repaired: true };
  let repaired = false;
  const mark = (): void => {
    repaired = true;
  };

  const stringList = (value: unknown): string[] => {
    if (!Array.isArray(value)) {
      mark();
      return [];
    }
    const kept = [...new Set(value.filter((v): v is string => typeof v === 'string'))];
    if (kept.length !== value.length) mark();
    return kept;
  };

  if (Object.keys(raw).some((k) => !CORE_KEYS.includes(k))) mark();

  let theme = CORE_DEFAULTS.theme;
  if (typeof raw.theme === 'string') theme = raw.theme;
  else mark();

  let height = CORE_DEFAULTS.height;
  if (typeof raw.height === 'number' && Number.isFinite(raw.height) && raw.height > 0)
    height = raw.height;
  else mark();

  let animations = CORE_DEFAULTS.animations;
  if (typeof raw.animations === 'string') animations = raw.animations;
  else mark();

  const layout: LayoutSettings = {};
  if (isRecord(raw.layout)) {
    if (Object.keys(raw.layout).some((k) => !(LAYOUT_SIDES as readonly string[]).includes(k)))
      mark();
    for (const side of LAYOUT_SIDES) {
      const value = raw.layout[side];
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        const kept = value.filter((v): v is string => typeof v === 'string');
        if (kept.length !== value.length) mark();
        layout[side] = kept;
      } else mark();
    }
  } else mark();

  const disabled = stringList(raw.disabled);

  let width = CORE_DEFAULTS.sidebar.width;
  let sections = { order: [] as string[], hidden: [] as string[], collapsed: [] as string[] };
  if (isRecord(raw.sidebar)) {
    const w = raw.sidebar.width;
    if (typeof w === 'number' && Number.isInteger(w)) {
      width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w));
      if (width !== w) mark();
    } else mark();
    if (isRecord(raw.sidebar.sections)) {
      const s = raw.sidebar.sections;
      sections = {
        order: stringList(s.order),
        hidden: stringList(s.hidden),
        collapsed: stringList(s.collapsed),
      };
    } else mark();
  } else mark();

  return {
    core: { theme, height, layout, disabled, sidebar: { width, sections }, animations },
    repaired,
  };
}

/** Returns the accepted (copied) value, or `undefined` when `value` does not satisfy `prop`. */
function accept(prop: SettingsProperty, value: unknown): unknown {
  switch (prop.type) {
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined;
    case 'string':
      if (typeof value !== 'string') return undefined;
      if (prop.enum && !prop.enum.includes(value)) return undefined;
      return value;
    case 'number':
    case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
      if (prop.type === 'integer' && !Number.isInteger(value)) return undefined;
      if (prop.enum && !prop.enum.includes(value)) return undefined;
      if (prop.minimum !== undefined && value < prop.minimum) return undefined;
      if (prop.maximum !== undefined && value > prop.maximum) return undefined;
      return value;
    case 'array':
      return Array.isArray(value) && value.every((v) => typeof v === 'string')
        ? [...value]
        : undefined;
    case 'object':
      if (!isRecord(value)) return undefined;
      return prop.properties ? normalizeGroup(prop.properties, value) : structuredClone(value);
  }
}

function normalizeGroup(
  properties: Record<string, SettingsProperty>,
  stored: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const defaults = defaultsFromSchema({ type: 'object', properties });
  const out: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(properties)) {
    const value = (stored ? accept(prop, stored[key]) : undefined) ?? defaults[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export function normalizeDocument(raw: unknown, manifests: SettingsManifest[]): NormalizeResult {
  const valid = isRecord(raw) && raw.schemaVersion === 1;
  let repaired = !valid;
  const source: Record<string, unknown> = valid ? raw : {};

  const { core, repaired: coreRepaired } = valid
    ? normalizeCore(source.core)
    : { core: structuredClone(CORE_DEFAULTS), repaired: false };
  if (coreRepaired) repaired = true;

  const storedModules = isRecord(source.modules) ? source.modules : {};
  if (valid && source.modules !== undefined && !isRecord(source.modules)) repaired = true;

  const modules: Record<string, ModuleEntry> = {};
  for (const [id, entry] of Object.entries(storedModules)) {
    if (isRecord(entry)) modules[id] = structuredClone(entry);
  }

  const migrated: string[] = [];
  for (const manifest of manifests) {
    if (!manifest.settings) continue;
    const stored = storedModules[manifest.id];
    const storedRecord = isRecord(stored) ? stored : undefined;
    if (storedRecord) {
      const hasValues = Object.keys(storedRecord).some((k) => k !== '_version');
      const version = storedRecord._version;
      if (version === undefined ? hasValues : version !== manifest.version)
        migrated.push(manifest.id);
    }
    modules[manifest.id] = {
      _version: manifest.version,
      ...normalizeGroup(manifest.settings.properties, storedRecord),
    };
  }

  return { doc: { schemaVersion: 1, core, modules }, migrated, repaired };
}

/** The module's values without `_version`. */
export function moduleValues(doc: SettingsDocument, id: string): Record<string, unknown> {
  const entry = doc.modules[id];
  if (!entry) return {};
  return structuredClone(
    Object.fromEntries(Object.entries(entry).filter(([key]) => key !== '_version')),
  );
}
