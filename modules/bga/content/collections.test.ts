import { describe, expect, it } from 'vitest';
import {
  BACKROOMS,
  COLLECTIONS,
  DEFAULT_COLLECTION,
  collectionOf,
  resolveLook,
  validateCollection,
  type Collection,
} from './collections';
import { BACKROOMS_EDITING, BACKROOMS_PALETTE } from './backrooms';
import { DEFAULT_EDITING, validateEditing } from './editing';
import { LOOKS, PLAYABLE, SCENES, type SceneId } from './scenes';
import { PALETTE } from './theme';
import { isKnownKind } from './transitions';

/** The playable order before the Backrooms scenes were added. */
const ULTRAMARINE = [
  'mech',
  'truss',
  'shards',
  'gauge',
  'streak',
  'city',
  'crt',
  'blade',
  'rain',
  'circle',
  'smoke',
  'bloom',
  'chess',
];

describe('BGA collections', () => {
  it('keeps the original playable order and every look in the default collection', () => {
    expect(DEFAULT_COLLECTION.scenes).toEqual(ULTRAMARINE);
    expect(PLAYABLE.slice(0, ULTRAMARINE.length)).toEqual(ULTRAMARINE);
    for (const scene of SCENES)
      expect(resolveLook(DEFAULT_COLLECTION, scene)).toEqual(LOOKS[scene]);
    // No palette, voice or grammar of its own: the ultramarine defaults.
    expect(DEFAULT_COLLECTION.style.palette).toBeUndefined();
    expect(DEFAULT_COLLECTION.editing).toBeUndefined();
    expect(DEFAULT_COLLECTION.opening).toBeUndefined();
  });

  it('pools every playable scene in some collection, and each pooled scene once', () => {
    const pooled = new Set(COLLECTIONS.flatMap((c) => c.scenes));
    for (const id of PLAYABLE) expect(pooled.has(id)).toBe(true);
    for (const c of COLLECTIONS) expect(new Set(c.scenes).size).toBe(c.scenes.length);
  });

  it('reuses a scene across collections and applies a per-scene override last', () => {
    const shared = { scenes: ['mech'] } as const;
    const a: Collection = {
      ...shared,
      id: 'a',
      label: 'A',
      style: { look: { pixel: 6, crt: true } },
      overrides: { mech: { crt: false } },
    };
    const b: Collection = { ...shared, id: 'b', label: 'B', style: { look: { pixel: 12 } } };
    expect(resolveLook(a, 'mech')).toEqual({ ...LOOKS.mech, pixel: 6, crt: false });
    expect(resolveLook(b, 'mech')).toEqual({ ...LOOKS.mech, pixel: 12 });
    expect(resolveLook(a, 'black')).toEqual(LOOKS.black);
  });

  it('finds a collection by id, falling back to the default one', () => {
    expect(collectionOf('backrooms')).toBe(BACKROOMS);
    expect(collectionOf('s3rl').label).toBe('S3RL Classic');
    expect(collectionOf('nope')).toBe(DEFAULT_COLLECTION);
    expect(collectionOf(undefined)).toBe(DEFAULT_COLLECTION);
  });

  it('rejects unusable collections with actionable errors', () => {
    const base: Collection = { id: 'x', label: 'X', scenes: ['mech'], style: { look: {} } };
    expect(() => validateCollection(base)).not.toThrow();
    expect(() => validateCollection({ ...base, scenes: [] })).toThrow(/no scenes/);
    expect(() => validateCollection({ ...base, scenes: ['title'] })).toThrow(/sequence scene/);
    expect(() => validateCollection({ ...base, scenes: ['mech', 'mech'] })).toThrow(/twice/);
    expect(() => validateCollection({ ...base, overrides: { city: { pixel: 2 } } })).toThrow(
      /not in its pool/,
    );
    expect(() => validateCollection({ ...base, opening: 'ghost' as unknown as SceneId })).toThrow(
      /ghost.*registry/,
    );
    expect(() =>
      validateCollection({ ...base, voice: { cards: [], subtitles: [['a']], captions: ['b'] } }),
    ).toThrow(/voice/);
    expect(() =>
      validateCollection({ ...base, editing: { ...DEFAULT_EDITING, fade: 'wipe' } }),
    ).toThrow(/fade kind "wipe"/);
  });
});

describe('Backrooms collection', () => {
  it('is valid and pools only the Backrooms scenes', () => {
    expect(() => validateCollection(BACKROOMS)).not.toThrow();
    expect(BACKROOMS.scenes).toEqual([
      'rooms',
      'hall',
      'wall',
      'static',
      'tape',
      'frames',
      'signs',
      'shatter',
      'dialogs',
      'doorway',
    ]);
    expect(BACKROOMS.opening).toBe('rooms');
    expect(BACKROOMS.breakdown).toBe('doorway');
  });

  it('grades through the measured mono-yellow palette', () => {
    expect(BACKROOMS.style.palette).toBe(BACKROOMS_PALETTE);
    expect(Object.keys(BACKROOMS_PALETTE).sort()).toEqual(Object.keys(PALETTE).sort());
    // The key mid-tone is ochre: red over green over blue, hue between 40 and 55 degrees.
    const [r, g, b] = BACKROOMS_PALETTE.ultramarine;
    const hue = (60 * (g - b)) / (r - b);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(hue).toBeGreaterThan(40);
    expect(hue).toBeLessThan(55);
    // The ramp brightens from night to the high mid-tones.
    const luma = ([x, y, z]: readonly number[]): number => 0.2126 * x! + 0.7152 * y! + 0.0722 * z!;
    const ramp = ['night', 'deep', 'ultramarine', 'periwinkle'] as const;
    for (let i = 1; i < ramp.length; i++)
      expect(luma(BACKROOMS_PALETTE[ramp[i]!])).toBeGreaterThan(
        luma(BACKROOMS_PALETTE[ramp[i - 1]!]),
      );
  });

  it('edits with plain crossfades, dips and stutters, and loops', () => {
    expect(() => validateEditing('backrooms', BACKROOMS_EDITING, isKnownKind)).not.toThrow();
    const kinds = new Set(
      [
        ...BACKROOMS_EDITING.calm,
        ...BACKROOMS_EDITING.mid,
        ...BACKROOMS_EDITING.fall,
        BACKROOMS_EDITING.rise,
      ].map((c) => c.kind),
    );
    expect(kinds).toEqual(new Set(['crossfade', 'dip', 'stutter']));
    expect(BACKROOMS_EDITING.fade).toBe('crossfade');
    expect(BACKROOMS_EDITING.loop).toMatchObject({ shots: 4 });
  });
});
