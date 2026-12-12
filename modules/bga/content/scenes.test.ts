import { describe, expect, it } from 'vitest';
import { SCENE_SHADERS, validateSceneShaders } from '../shaders/scene-shaders';
import {
  LOOKS,
  PLAYABLE,
  PROFILES,
  REGISTRY,
  SCENES,
  validateRegistry,
  validateScene,
  type SceneDescriptor,
} from './scenes';
import * as shaders from '../shaders/shaders';

const base = (over: Partial<SceneDescriptor> = {}): SceneDescriptor => ({
  id: 'x',
  profile: { energy: 0.5, bright: 0.5 },
  playable: true,
  tags: [],
  params: [],
  look: { tint: 0, crt: false, pixel: 0, trail: 0.3, zoom: 1 },
  ...over,
});

describe('scene validation', () => {
  it('accepts a well-formed descriptor', () => {
    expect(() => validateScene(base())).not.toThrow();
  });

  it('rejects a profile outside 0..1', () => {
    expect(() => validateScene(base({ profile: { energy: 1.2, bright: 0.5 } }))).toThrow(
      /x.*profile\.energy/,
    );
    expect(() => validateScene(base({ profile: { energy: 0.5, bright: -0.1 } }))).toThrow(
      /x.*profile\.bright/,
    );
  });

  it('rejects a ParamDef default outside min..max', () => {
    const param = {
      type: 'float' as const,
      min: 0,
      max: 1,
      default: 2,
      step: 0.1,
      label: 'Amount',
    };
    expect(() => validateScene(base({ params: [param] }))).toThrow(/x.*Amount.*default/);
    expect(() => validateScene(base({ params: [{ ...param, default: 0.5 }] }))).not.toThrow();
  });

  it('rejects a duplicate id', () => {
    expect(() => validateRegistry([base({ id: 'a' }), base({ id: 'a' })])).toThrow(/duplicate.*a/i);
  });
});

describe('built-in registry', () => {
  it('is valid', () => {
    expect(() => validateRegistry(REGISTRY)).not.toThrow();
  });

  it('derives the same lists as before the registry, plus the Backrooms scenes after them', () => {
    expect([...SCENES]).toEqual([
      'mech',
      'truss',
      'shards',
      'gauge',
      'streak',
      'city',
      'crt',
      'blade',
      'rain',
      'whiteout',
      'circle',
      'smoke',
      'title',
      'black',
      'endcard',
      'bloom',
      'chess',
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
    expect([...PLAYABLE]).toEqual([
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
    expect(PROFILES).toMatchObject({
      bloom: { energy: 0.25, bright: 0.5 },
      circle: { energy: 0.2, bright: 0.2 },
      smoke: { energy: 0.3, bright: 0.4 },
      mech: { energy: 0.4, bright: 0.45 },
      rain: { energy: 0.4, bright: 0.85 },
      crt: { energy: 0.5, bright: 0.25 },
      gauge: { energy: 0.6, bright: 0.5 },
      truss: { energy: 0.7, bright: 0.85 },
      streak: { energy: 0.7, bright: 0.7 },
      shards: { energy: 0.8, bright: 0.6 },
      city: { energy: 0.85, bright: 0.55 },
      blade: { energy: 0.9, bright: 0.55 },
      title: { energy: 0, bright: 0 },
      whiteout: { energy: 0, bright: 0 },
      black: { energy: 0, bright: 0 },
      endcard: { energy: 0, bright: 0 },
      chess: { energy: 0.55, bright: 0.8 },
    });
    expect(LOOKS).toMatchObject({
      mech: { tint: 0, crt: false, pixel: 0, trail: 0.55, zoom: 1.004 },
      truss: { tint: 0, crt: false, pixel: 0, trail: 0.35, zoom: 1.006 },
      shards: { tint: 0, crt: false, pixel: 0, trail: 0.3, zoom: 1.0 },
      gauge: { tint: 0, crt: false, pixel: 0, trail: 0.5, zoom: 1.003 },
      streak: { tint: 0, crt: false, pixel: 0, trail: 0.62, zoom: 1.01 },
      city: { tint: 1, crt: false, pixel: 7, trail: 0.35, zoom: 1.01 },
      crt: { tint: 0, crt: true, pixel: 0, trail: 0.7, zoom: 1.0 },
      blade: { tint: 0, crt: false, pixel: 0, trail: 0.6, zoom: 1.0 },
      rain: { tint: 0, crt: false, pixel: 0, trail: 0.45, zoom: 0.998 },
      whiteout: { tint: 2, crt: false, pixel: 0, trail: 0.2, zoom: 1.0 },
      circle: { tint: 0, crt: true, pixel: 0, trail: 0.4, zoom: 1.0 },
      smoke: { tint: 1, crt: false, pixel: 0, trail: 0.78, zoom: 1.012 },
      title: { tint: 0, crt: false, pixel: 0, trail: 0.2, zoom: 1.0 },
      black: { tint: 0, crt: false, pixel: 0, trail: 0, zoom: 1.0 },
      endcard: { tint: 3, crt: false, pixel: 0, trail: 0.2, zoom: 1.0 },
      bloom: { tint: 0, crt: false, pixel: 0, trail: 0.3, zoom: 1.002 },
      chess: { tint: 0, crt: false, pixel: 0, trail: 0.4, zoom: 1.003 },
    });
  });

  it('weights bloom 1.5 and blade 0.8 for selection, everything else at the default', () => {
    const weights = Object.fromEntries(
      (REGISTRY as readonly SceneDescriptor[]).map((s) => [s.id, s.selectionWeight ?? 1]),
    );
    expect(weights.bloom).toBe(1.5);
    expect(weights.blade).toBe(0.8);
    expect(Object.entries(weights).filter(([, w]) => w !== 1)).toHaveLength(2);
  });

  it('rejects a scene without a shader, naming the scene and where to add it', () => {
    expect(() => validateSceneShaders(['ghost'], { ghost: '' })).toThrow(/ghost.*SCENE_SHADERS/);
    expect(() => validateSceneShaders(['ghost'], {})).toThrow(/ghost/);
    expect(() => validateSceneShaders(SCENES)).not.toThrow();
  });

  it('maps every scene to its shader', () => {
    expect(Object.keys(SCENE_SHADERS)).toEqual([...SCENES]);
    for (const id of SCENES) expect(SCENE_SHADERS[id]).toMatch(/^#version 300 es/);
    expect(SCENE_SHADERS.mech).toBe(shaders.MECH);
    expect(SCENE_SHADERS.bloom).toBe(shaders.BLOOM);
    expect(SCENE_SHADERS.chess).toBe(shaders.CHESS);
  });

  it('keeps the text traits of the old sets', () => {
    const subtitled = (REGISTRY as readonly SceneDescriptor[])
      .filter((s) => s.subtitle)
      .map((s) => s.id);
    expect(new Set(subtitled)).toEqual(
      new Set(['mech', 'bloom', 'gauge', 'streak', 'blade', 'shards', 'chess']),
    );
    const typed = (REGISTRY as readonly SceneDescriptor[])
      .filter((s) => s.subtitle === 'typed')
      .map((s) => s.id);
    expect(new Set(typed)).toEqual(new Set(['gauge', 'streak']));
  });
});

describe('Backrooms scenes', () => {
  const backrooms = (REGISTRY as readonly SceneDescriptor[]).filter((s) =>
    s.tags.includes('backrooms'),
  );

  it('are ten playable scenes, tagged, with a profile spread over the energy range', () => {
    expect(backrooms.map((s) => s.id)).toEqual([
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
    expect(backrooms.every((s) => s.playable)).toBe(true);
    const energies = backrooms.map((s) => s.profile.energy);
    expect(Math.min(...energies)).toBeLessThanOrEqual(0.15);
    expect(Math.max(...energies)).toBeGreaterThanOrEqual(0.85);
  });

  it('carry their text as captions or the camcorder display, never the ultramarine subtitle', () => {
    for (const s of backrooms) expect(s.subtitle).toBeUndefined();
    expect(backrooms.filter((s) => s.osd).map((s) => s.id)).toEqual(['tape']);
    const caption = Object.fromEntries(
      backrooms.filter((s) => s.caption).map((s) => [s.id, s.caption!.size]),
    );
    expect(caption).toEqual({
      rooms: 'small',
      hall: 'small',
      wall: 'big',
      static: 'small',
      frames: 'small',
      doorway: 'small',
    });
  });

  it('use the tape and letterbox looks where the reference does', () => {
    expect(LOOKS.tape.vhs).toBe(1);
    expect(LOOKS.hall.letterbox).toBeGreaterThan(0);
    expect(LOOKS.doorway.letterbox).toBeGreaterThan(0);
    // The original scenes carry neither.
    for (const id of ['mech', 'city', 'crt', 'chess'] as const) {
      expect(LOOKS[id].vhs).toBeUndefined();
      expect(LOOKS[id].letterbox).toBeUndefined();
    }
  });

  it('rejects a tape, letterbox or caption chance out of range', () => {
    const look = { tint: 0, crt: false, pixel: 0, trail: 0.3, zoom: 1 };
    expect(() => validateScene(base({ look: { ...look, vhs: 1.5 } }))).toThrow(/vhs/);
    expect(() => validateScene(base({ look: { ...look, letterbox: 0.4 } }))).toThrow(/letterbox/);
    expect(() =>
      validateScene(base({ caption: { chance: 2, size: 'small', typed: false } })),
    ).toThrow(/caption\.chance/);
  });
});
