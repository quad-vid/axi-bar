import { describe, expect, it } from 'vitest';
import type { RegistryEntry } from '../registry/registry';
import { minimal } from '../sdk/manifest.fixtures';
import type { Manifest, SlotName } from '../sdk/types';
import { computeLayout, readLayout } from './layout';

function entry(
  id: string,
  slot: SlotName = 'right',
  extra: Partial<Manifest> = {},
  status: RegistryEntry['status'] = 'resolved',
): RegistryEntry {
  return {
    id,
    status,
    baseUrl: `../modules/${id}/`,
    manifest: { ...minimal('ui', id), slot, ...extra },
  };
}

const ids = (list: { entry: RegistryEntry }[]): string[] => list.map((p) => p.entry.id);

describe('computeLayout', () => {
  it('orders by manifest slot, priority ascending, then id', () => {
    const out = computeLayout([
      entry('zeta', 'right', { priority: 10 }),
      entry('alpha', 'right', { priority: 10 }),
      entry('mid', 'right'),
      entry('late', 'right', { priority: 90 }),
      entry('left-a', 'left'),
      entry('mid-c', 'center'),
    ]);
    expect(ids(out.right)).toEqual(['alpha', 'zeta', 'mid', 'late']);
    expect(ids(out.left)).toEqual(['left-a']);
    expect(ids(out.center)).toEqual(['mid-c']);
  });

  it('priority defaults to 50 and 0 sorts first', () => {
    const out = computeLayout([
      entry('b-default', 'left'),
      entry('a-zero', 'left', { priority: 0 }),
      entry('c-fifty', 'left', { priority: 50 }),
    ]);
    expect(ids(out.left)).toEqual(['a-zero', 'b-default', 'c-fifty']);
  });

  it('user layout overrides slot and order; listed ids come first', () => {
    const out = computeLayout(
      [
        entry('clock', 'center'),
        entry('media', 'center'),
        entry('gpu-temp', 'right'),
        entry('system', 'right', { priority: 1 }),
        entry('extra', 'right', { priority: 2 }),
      ],
      { left: ['gpu-temp'], center: ['media', 'clock'], right: ['system'] },
    );
    expect(ids(out.left)).toEqual(['gpu-temp']);
    expect(ids(out.center)).toEqual(['media', 'clock']);
    expect(ids(out.right)).toEqual(['system', 'extra']);
  });

  it('unlisted entries follow listed ones in their manifest slot', () => {
    const out = computeLayout([entry('a', 'left', { priority: 1 }), entry('b', 'left')], {
      left: ['b'],
    });
    expect(ids(out.left)).toEqual(['b', 'a']);
  });

  it('ignores unknown ids, non-resolved entries and duplicates (first mention wins)', () => {
    const out = computeLayout(
      [
        entry('a', 'left'),
        entry('rej', 'left', {}, 'rejected'),
        entry('off', 'left', {}, 'disabled'),
        { id: 'nomanifest', status: 'resolved', baseUrl: '' },
      ],
      { left: ['ghost', 'a', 'rej', 'off', 'nomanifest'], right: ['a'] },
    );
    expect(ids(out.left)).toEqual(['a']);
    expect(out.right).toEqual([]);
    expect(out.center).toEqual([]);
  });

  it('flags collapse: auto as collapsible', () => {
    const out = computeLayout([
      entry('a', 'right', { collapse: 'auto' }),
      entry('b', 'right', { collapse: 'never', priority: 60 }),
      entry('c', 'right', { priority: 70 }),
    ]);
    expect(out.right.map((p) => p.collapsible)).toEqual([true, false, false]);
  });

  it('places a resolved module without slot in no island and does not throw', () => {
    const sectionOnly = entry('only-section');
    if (sectionOnly.manifest) delete (sectionOnly.manifest as Partial<Manifest>).slot;
    const user = { left: ['only-section'], right: ['only-section'] };
    expect(() => computeLayout([sectionOnly], user)).not.toThrow();
    expect(computeLayout([sectionOnly])).toEqual({ left: [], center: [], right: [] });
    expect(computeLayout([sectionOnly], user)).toEqual({ left: [], center: [], right: [] });
  });

  it('keeps placing slotted modules next to a slotless one', () => {
    const sectionOnly = entry('only-section');
    if (sectionOnly.manifest) delete (sectionOnly.manifest as Partial<Manifest>).slot;
    const out = computeLayout([sectionOnly, entry('bar-item', 'left')]);
    expect(ids(out.left)).toEqual(['bar-item']);
    expect(out.center).toEqual([]);
    expect(out.right).toEqual([]);
  });

  it('returns empty slots for an empty registry', () => {
    expect(computeLayout([])).toEqual({ left: [], center: [], right: [] });
  });
});

describe('readLayout', () => {
  it('reads core.layout arrays of strings', () => {
    expect(readLayout({ layout: { left: ['a'], center: ['b', 'c'], right: [] } })).toEqual({
      left: ['a'],
      center: ['b', 'c'],
      right: [],
    });
  });

  it.each([undefined, null, 5, 'x', {}, { layout: null }, { layout: [] }])(
    'tolerates garbage %j',
    (core) => {
      expect(readLayout(core)).toEqual({});
    },
  );

  it('drops non-array slots and non-string members', () => {
    expect(readLayout({ layout: { left: 'a', center: ['b', 3, null], right: ['c'] } })).toEqual({
      center: ['b'],
      right: ['c'],
    });
  });
});
