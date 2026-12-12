import { describe, expect, it } from 'vitest';
import {
  COLLECTIONS,
  DEFAULT_COLLECTION,
  collectionOf,
  resolveLook,
  validateCollection,
  type Collection,
} from './collections';
import { DEFAULT_EDITING } from './editing';
import { LOOKS, PLAYABLE, SCENES, type SceneId } from './scenes';

/** The default collection's playable order. */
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
