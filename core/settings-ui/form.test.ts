import { describe, expect, it } from 'vitest';
import type { SettingsSchema } from '../sdk/types';
import { applyField, fieldsFromSchema, type FieldDescriptor } from './form';

const schema: SettingsSchema = {
  type: 'object',
  properties: {
    showPercent: { type: 'boolean', default: true, title: 'Show percent', description: 'Help' },
    mode: { type: 'string', enum: ['popover', 'sidebar'], default: 'popover' },
    lowThreshold: { type: 'integer', minimum: 5, maximum: 50, default: 20, title: 'Low (%)' },
    opacity: { type: 'number', minimum: 0, maximum: 1, default: 0.5 },
    ratio: { type: 'number', default: 1.5, title: 'Ratio' },
    retries: { type: 'integer', default: 3 },
    label: { type: 'string', default: '' },
    token: { type: 'string', default: '', 'x-axi-secret': 'api-token', title: 'API token' },
    hosts: { type: 'array', items: { type: 'string' }, default: [] },
    advanced: {
      type: 'object',
      title: 'Advanced',
      properties: {
        verbose: { type: 'boolean', default: false },
        depth: { type: 'integer', minimum: 1, maximum: 9, default: 3 },
      },
    },
  },
};

const fields = (): FieldDescriptor[] => fieldsFromSchema(schema);
const field = (key: string): FieldDescriptor => {
  const found = fields().find((f) => f.key === key);
  if (!found) throw new Error(`no field ${key}`);
  return found;
};

describe('fieldsFromSchema', () => {
  it('keeps the property order', () => {
    expect(fields().map((f) => f.key)).toEqual([
      'showPercent',
      'mode',
      'lowThreshold',
      'opacity',
      'ratio',
      'retries',
      'label',
      'token',
      'hosts',
      'advanced',
    ]);
  });

  it('boolean → switch, with title as label and description as help', () => {
    expect(field('showPercent')).toMatchObject({
      key: 'showPercent',
      path: ['showPercent'],
      label: 'Show percent',
      description: 'Help',
      kind: 'switch',
    });
  });

  it('the label falls back to the key and description is absent when missing', () => {
    const mode = field('mode');
    expect(mode.label).toBe('mode');
    expect('description' in mode).toBe(false);
  });

  it('string + enum → choice with its options', () => {
    expect(field('mode')).toMatchObject({ kind: 'choice', options: ['popover', 'sidebar'] });
  });

  it('integer with both bounds → slider with step 1', () => {
    expect(field('lowThreshold')).toMatchObject({
      kind: 'slider',
      min: 5,
      max: 50,
      step: 1,
      label: 'Low (%)',
    });
  });

  it('number with both bounds → slider with step "any"', () => {
    expect(field('opacity')).toMatchObject({ kind: 'slider', min: 0, max: 1, step: 'any' });
  });

  it('number or integer without both bounds → numeric input (kind "number"), no min/max/step required', () => {
    expect(field('ratio').kind).toBe('number');
    expect(field('retries').kind).toBe('number');
  });

  it('a number with only one bound is not a slider', () => {
    const [f] = fieldsFromSchema({
      type: 'object',
      properties: { n: { type: 'number', minimum: 0, default: 1 } },
    });
    expect(f?.kind).toBe('number');
  });

  it('plain string → text', () => {
    expect(field('label').kind).toBe('text');
  });

  it('x-axi-secret → secret, carrying the logical name and no default value', () => {
    const token = field('token');
    expect(token).toMatchObject({ kind: 'secret', secret: 'api-token', label: 'API token' });
    expect('default' in token).toBe(false);
  });

  it('array of string → list', () => {
    expect(field('hosts').kind).toBe('list');
  });

  it('object → group whose children carry the full path', () => {
    const group = field('advanced');
    expect(group).toMatchObject({ kind: 'group', label: 'Advanced', path: ['advanced'] });
    expect(group.children?.map((c) => c.path)).toEqual([
      ['advanced', 'verbose'],
      ['advanced', 'depth'],
    ]);
    expect(group.children?.map((c) => c.kind)).toEqual(['switch', 'slider']);
  });

  it('an empty schema has no fields', () => {
    expect(fieldsFromSchema({ type: 'object', properties: {} })).toEqual([]);
  });

  it('does not mutate the schema', () => {
    const before = JSON.stringify(schema);
    fields();
    expect(JSON.stringify(schema)).toBe(before);
  });
});

describe('applyField', () => {
  const values = {
    showPercent: true,
    mode: 'popover',
    lowThreshold: 20,
    opacity: 0.5,
    ratio: 1.5,
    retries: 3,
    label: 'x',
    hosts: ['a'],
    advanced: { verbose: false, depth: 3 },
  };

  it('returns a new object and never mutates the input', () => {
    const frozen = structuredClone(values);
    const next = applyField(values, field('showPercent'), false);
    expect(next).not.toBe(values);
    expect(next.showPercent).toBe(false);
    expect(values).toEqual(frozen);
  });

  it('keeps the other values', () => {
    expect(applyField(values, field('mode'), 'sidebar')).toEqual({ ...values, mode: 'sidebar' });
  });

  it('integer slider: rounds', () => {
    expect(applyField(values, field('lowThreshold'), 30.6).lowThreshold).toBe(31);
  });

  it('integer slider: parses numeric strings (range inputs report strings)', () => {
    expect(applyField(values, field('lowThreshold'), '30').lowThreshold).toBe(30);
  });

  it('slider: clamps to the bounds', () => {
    expect(applyField(values, field('lowThreshold'), 999).lowThreshold).toBe(50);
    expect(applyField(values, field('lowThreshold'), -4).lowThreshold).toBe(5);
  });

  it('number slider: clamps but does not round', () => {
    expect(applyField(values, field('opacity'), 0.25).opacity).toBe(0.25);
    expect(applyField(values, field('opacity'), '7').opacity).toBe(1);
  });

  it('numeric input: parses, and rounds only integers', () => {
    expect(applyField(values, field('ratio'), '2.75').ratio).toBe(2.75);
    expect(applyField(values, field('retries'), '7.6').retries).toBe(8);
  });

  it('numeric input: an unparseable value leaves the values unchanged', () => {
    const next = applyField(values, field('ratio'), 'abc');
    expect(next).toEqual(values);
    expect(next).not.toBe(values);
  });

  it('text: keeps what was typed (no trim)', () => {
    expect(applyField(values, field('label'), '  hi ').label).toBe('  hi ');
  });

  it('list: stores the string array', () => {
    expect(applyField(values, field('hosts'), ['a', 'b']).hosts).toEqual(['a', 'b']);
  });

  it('group child: sets the nested value without touching the original or siblings', () => {
    const child = field('advanced').children?.[1];
    if (!child) throw new Error('no child');
    const next = applyField(values, child, 99);
    expect(next.advanced).toEqual({ verbose: false, depth: 9 });
    expect(values.advanced).toEqual({ verbose: false, depth: 3 });
    expect(next.advanced).not.toBe(values.advanced);
  });

  it('group child: creates the group object when it is missing', () => {
    const child = field('advanced').children?.[0];
    if (!child) throw new Error('no child');
    expect(applyField({}, child, true)).toEqual({ advanced: { verbose: true } });
  });

  it('secret: the value never lands in the values', () => {
    const next = applyField(values, field('token'), 'hunter2');
    expect(next).toEqual(values);
    expect(JSON.stringify(next)).not.toContain('hunter2');
  });
});
