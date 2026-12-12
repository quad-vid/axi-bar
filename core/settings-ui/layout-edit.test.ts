import { describe, expect, it } from 'vitest';
import type { RegistryEntry } from '../registry/registry';
import { minimal } from '../sdk/manifest.fixtures';
import type { Manifest, SlotName } from '../sdk/types';
import { CORE_DEFAULTS, type CoreSettings } from '../settings/document';
import {
  exportText,
  layoutColumns,
  moveItem,
  parseImport,
  toLayoutSettings,
  type LayoutColumns,
} from './layout-edit';

function entry(
  id: string,
  opts: {
    name?: string;
    slot?: SlotName;
    priority?: number;
    status?: RegistryEntry['status'];
  } = {},
): RegistryEntry {
  const manifest: Manifest = {
    ...minimal('ui', id),
    name: opts.name ?? id.toUpperCase(),
    slot: opts.slot ?? 'left',
    ...(opts.priority === undefined ? {} : { priority: opts.priority }),
  };
  return { id, manifest, status: opts.status ?? 'resolved', baseUrl: `/m/${id}/` };
}

const coreWith = (patch: Partial<CoreSettings>): CoreSettings => ({
  ...structuredClone(CORE_DEFAULTS),
  ...patch,
});

const item = (id: string, enabled = true) => ({ id, name: id.toUpperCase(), enabled });

const cols: LayoutColumns = {
  left: [item('a'), item('b'), item('c')],
  center: [item('d')],
  right: [item('e', false)],
};

describe('layoutColumns', () => {
  it('places modules by manifest slot and priority, with name and enabled', () => {
    const result = layoutColumns(
      [
        entry('clock', { name: 'Clock', slot: 'left' }),
        entry('weather', { name: 'Weather', slot: 'right', priority: 40 }),
        entry('net', { name: 'Net', slot: 'right', priority: 30 }),
        entry('title', { name: 'Title', slot: 'center' }),
      ],
      coreWith({}),
    );
    expect(result).toEqual({
      left: [{ id: 'clock', name: 'Clock', enabled: true }],
      center: [{ id: 'title', name: 'Title', enabled: true }],
      right: [
        { id: 'net', name: 'Net', enabled: true },
        { id: 'weather', name: 'Weather', enabled: true },
      ],
    });
  });

  it('honours the user layout order and slot override', () => {
    const result = layoutColumns(
      [entry('a', { slot: 'left' }), entry('b', { slot: 'left' }), entry('c', { slot: 'right' })],
      coreWith({ layout: { left: ['b', 'c'], right: ['a'] } }),
    );
    expect(result.left.map((i) => i.id)).toEqual(['b', 'c']);
    expect(result.right.map((i) => i.id)).toEqual(['a']);
    expect(result.center).toEqual([]);
  });

  it('keeps modules in core.disabled in their slot with enabled false', () => {
    const result = layoutColumns(
      [entry('a', { slot: 'left' }), entry('b', { slot: 'left' })],
      coreWith({ disabled: ['a'] }),
    );
    expect(result.left).toEqual([
      { id: 'a', name: 'A', enabled: false },
      { id: 'b', name: 'B', enabled: true },
    ]);
  });

  it('includes registry-disabled entries as not enabled', () => {
    const result = layoutColumns([entry('a', { status: 'disabled' })], coreWith({}));
    expect(result.left).toEqual([{ id: 'a', name: 'A', enabled: false }]);
  });

  it('excludes rejected entries and section-only modules (no slot)', () => {
    const noSlot: Partial<Manifest> = minimal('ui', 'sect');
    delete noSlot.slot;
    const sectionOnly: RegistryEntry = {
      id: 'sect',
      manifest: noSlot as Manifest,
      status: 'resolved',
      baseUrl: '/m/sect/',
    };
    const rejected: RegistryEntry = { ...entry('bad'), status: 'rejected', reason: 'nope' };
    const result = layoutColumns([sectionOnly, rejected, entry('ok')], coreWith({}));
    expect(result.left.map((i) => i.id)).toEqual(['ok']);
    expect(result.center).toEqual([]);
    expect(result.right).toEqual([]);
  });

  it('ignores unknown ids in the user layout', () => {
    const result = layoutColumns([entry('a')], coreWith({ layout: { left: ['ghost', 'a'] } }));
    expect(result.left.map((i) => i.id)).toEqual(['a']);
  });
});

describe('moveItem', () => {
  it('moves across columns at the given index', () => {
    const next = moveItem(cols, 'b', 'center', 0);
    expect(next.left.map((i) => i.id)).toEqual(['a', 'c']);
    expect(next.center.map((i) => i.id)).toEqual(['b', 'd']);
  });

  it('reorders within the same column (index is the position in the result)', () => {
    expect(moveItem(cols, 'a', 'left', 2).left.map((i) => i.id)).toEqual(['b', 'c', 'a']);
    expect(moveItem(cols, 'c', 'left', 0).left.map((i) => i.id)).toEqual(['c', 'a', 'b']);
  });

  it('clamps the index', () => {
    expect(moveItem(cols, 'a', 'right', 99).right.map((i) => i.id)).toEqual(['e', 'a']);
    expect(moveItem(cols, 'c', 'center', -5).center.map((i) => i.id)).toEqual(['c', 'd']);
  });

  it('keeps the enabled flag and name of the moved item', () => {
    expect(moveItem(cols, 'e', 'left', 0).left[0]).toEqual({ id: 'e', name: 'E', enabled: false });
  });

  it('is immutable', () => {
    const before = structuredClone(cols);
    const next = moveItem(cols, 'a', 'right', 0);
    expect(cols).toEqual(before);
    expect(next).not.toBe(cols);
    expect(next.left).not.toBe(cols.left);
  });

  it('an unknown id leaves the columns equal', () => {
    expect(moveItem(cols, 'ghost', 'left', 0)).toEqual(cols);
  });
});

describe('toLayoutSettings', () => {
  it('lists all ids per slot, enabled or not', () => {
    expect(toLayoutSettings(cols)).toEqual({
      left: ['a', 'b', 'c'],
      center: ['d'],
      right: ['e'],
    });
  });

  it('keeps empty slots as empty arrays', () => {
    expect(toLayoutSettings({ left: [], center: [], right: [] })).toEqual({
      left: [],
      center: [],
      right: [],
    });
  });
});

describe('parseImport', () => {
  it('accepts { layout, disabled }', () => {
    const text = JSON.stringify({
      layout: { left: ['a'], center: [], right: ['b', 'c'] },
      disabled: ['c'],
    });
    expect(parseImport(text)).toEqual({
      ok: true,
      layout: { left: ['a'], center: [], right: ['b', 'c'] },
      disabled: ['c'],
    });
  });

  it('drops unknown slots and non-string ids', () => {
    const text = JSON.stringify({
      layout: { left: ['a', 1, null, 'b'], top: ['x'], right: 'nope' },
      disabled: ['c', 2, {}],
    });
    const result = parseImport(text);
    expect(result).toMatchObject({ ok: true, disabled: ['c'] });
    if (!result.ok) throw new Error('expected ok');
    expect(result.layout.left).toEqual(['a', 'b']);
    expect(result.layout).not.toHaveProperty('top');
    expect(result.layout.right ?? []).toEqual([]);
  });

  it('rejects invalid JSON', () => {
    const result = parseImport('{not json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
  });

  it.each(['[]', '42', 'null', '"text"', '{"layout":"x","disabled":[]}'])(
    'rejects the wrong shape %s',
    (text) => {
      expect(parseImport(text).ok).toBe(false);
    },
  );
});

describe('exportText', () => {
  it('is pretty JSON of { layout, disabled }', () => {
    const core = coreWith({ layout: { left: ['a'], right: ['b'] }, disabled: ['b'] });
    const text = exportText(core);
    expect(text).toBe(JSON.stringify({ layout: core.layout, disabled: core.disabled }, null, 2));
    expect(text).toContain('\n');
  });

  it('round-trips through parseImport', () => {
    const core = coreWith({ layout: { left: ['a'], center: ['z'] }, disabled: ['a'] });
    expect(parseImport(exportText(core))).toEqual({
      ok: true,
      layout: core.layout,
      disabled: core.disabled,
    });
  });
});
