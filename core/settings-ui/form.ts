/** Pure form model for module settings (PRD §7.3): descriptors from a schema and immutable updates. */
import type { SettingsProperty, SettingsSchema } from '../sdk/types';

export type FieldKind =
  'switch' | 'text' | 'number' | 'secret' | 'choice' | 'slider' | 'list' | 'group';

export interface FieldDescriptor {
  key: string;
  path: string[];
  label: string;
  description?: string;
  kind: FieldKind;
  /** `choice` */
  options?: (string | number)[];
  /** `slider` */
  min?: number;
  max?: number;
  step?: number | 'any';
  /** `number` and `slider`: whether only whole numbers are allowed. */
  integer?: boolean;
  /** `secret`: logical secret name. */
  secret?: string;
  /** `group` */
  children?: FieldDescriptor[];
}

function kindOf(prop: SettingsProperty): FieldKind {
  if (prop['x-axi-secret'] !== undefined) return 'secret';
  switch (prop.type) {
    case 'boolean':
      return 'switch';
    case 'string':
      return prop.enum ? 'choice' : 'text';
    case 'integer':
    case 'number':
      return prop.minimum !== undefined && prop.maximum !== undefined ? 'slider' : 'number';
    case 'array':
      return 'list';
    case 'object':
      return 'group';
  }
}

function describe(key: string, prop: SettingsProperty, parent: string[]): FieldDescriptor {
  const kind = kindOf(prop);
  const path = [...parent, key];
  const field: FieldDescriptor = { key, path, label: prop.title ?? key, kind };
  if (prop.description !== undefined) field.description = prop.description;
  if (kind === 'choice' && prop.enum) field.options = [...prop.enum];
  if (kind === 'slider' || kind === 'number') field.integer = prop.type === 'integer';
  if (kind === 'slider' && prop.minimum !== undefined && prop.maximum !== undefined) {
    field.min = prop.minimum;
    field.max = prop.maximum;
    field.step = prop.type === 'integer' ? 1 : 'any';
  }
  if (kind === 'secret') field.secret = prop['x-axi-secret'] ?? '';
  if (kind === 'group') {
    field.children = Object.entries(prop.properties ?? {}).map(([k, p]) => describe(k, p, path));
  }
  return field;
}

export function fieldsFromSchema(schema: SettingsSchema): FieldDescriptor[] {
  return Object.entries(schema.properties).map(([key, prop]) => describe(key, prop, []));
}

function parseValue(field: FieldDescriptor, raw: unknown): { value: unknown } | null {
  switch (field.kind) {
    case 'slider':
    case 'number': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
      if (raw === '' || !Number.isFinite(n)) return null;
      let value = field.integer === true ? Math.round(n) : n;
      if (field.min !== undefined) value = Math.max(field.min, value);
      if (field.max !== undefined) value = Math.min(field.max, value);
      return { value };
    }
    case 'switch':
      return typeof raw === 'boolean' ? { value: raw } : null;
    case 'list':
      return Array.isArray(raw) ? { value: raw.map(String) } : null;
    case 'text':
    case 'choice':
      return { value: raw };
    case 'secret':
    case 'group':
      return null;
  }
}

function setIn(
  target: Record<string, unknown>,
  path: string[],
  value: unknown,
): Record<string, unknown> {
  const [head, ...rest] = path;
  if (head === undefined) return target;
  if (rest.length === 0) return { ...target, [head]: value };
  const child = target[head];
  const base =
    typeof child === 'object' && child !== null && !Array.isArray(child)
      ? (child as Record<string, unknown>)
      : {};
  return { ...target, [head]: setIn(base, rest, value) };
}

/** Returns new values with `raw` parsed for `field`; secrets and unparseable input change nothing. */
export function applyField(
  values: Record<string, unknown>,
  field: FieldDescriptor,
  raw: unknown,
): Record<string, unknown> {
  const parsed = parseValue(field, raw);
  if (!parsed) return { ...values };
  return setIn(values, field.path, parsed.value);
}
