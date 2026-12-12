import { describe, expect, it, vi } from 'vitest';
import { SHOT_FX, shotFxEffect, withoutShotFx, type ShotFxExtras } from './effects';
import { composeSource, type PostFrame } from './post';
import { PALETTE } from '../content/theme';
import { LOOKS } from '../content/scenes';
import type { BindContext } from './post';

const extras = (patch: Partial<ShotFxExtras> = {}): ShotFxExtras => ({
  kind: 'kaleido',
  amount: 0.8,
  variant: 1,
  seed: 0.25,
  ...patch,
});

const frame = (bag: Record<string, unknown> = {}): PostFrame => ({
  time: 3,
  flash: 0,
  kick: 0,
  bass: 0,
  level: 0,
  width: 640,
  height: 360,
  look: LOOKS.mech,
  palette: PALETTE,
  extras: bag,
});

describe('shotFxEffect', () => {
  it('is fused into the composite: hooks only, no render pass', () => {
    const fx = shotFxEffect();
    expect(fx.id).toBe(SHOT_FX);
    expect('pass' in fx).toBe(false);
    expect(Object.keys(fx.hooks).sort()).toEqual(['decl', 'light', 'sample', 'warp']);
  });

  it('is active only while the host hands it a visible effect', () => {
    const fx = shotFxEffect();
    expect(fx.active?.(frame())).toBe(false);
    expect(fx.active?.(frame({ [SHOT_FX]: extras() }))).toBe(true);
    expect(fx.active?.(frame({ [SHOT_FX]: extras({ amount: 0 }) }))).toBe(false);
    expect(fx.active?.(frame({ [SHOT_FX]: null }))).toBe(false);
  });

  it('writes the four effects: mirrored tiles 2×1, 2×2 and 4×2, RGB split with bands, ghosts, 6/8 segments', () => {
    const src = composeSource([shotFxEffect()]);
    for (const needle of [
      'vec2(2., 1.)',
      'vec2(2., 2.)',
      'vec2(4., 2.)',
      'lr = texture',
      'lb = texture',
      'ghost',
      '6.',
      '8.',
    ])
      expect(src).toContain(needle);
    expect(src).toContain('uFxKind');
  });

  it('remaps uv before the image is sampled and gives the light its screen uv back', () => {
    const src = composeSource([shotFxEffect()]);
    expect(src.indexOf('vec2 fxScreen = uv')).toBeLessThan(src.indexOf('vec4 c0 = texture'));
    expect(src.indexOf('uv -= fxOffset')).toBeGreaterThan(src.indexOf('vec4 c0 = texture'));
  });

  it('binds the kind code, amount, layout and seed', () => {
    const fx = shotFxEffect();
    const set1 = vi.fn();
    const bind = (kind: ShotFxExtras['kind']): void =>
      fx.bind?.({
        painter: { set1 },
        program: {},
        frame: frame({ [SHOT_FX]: extras({ kind }) }),
      } as unknown as BindContext);
    bind('kaleido');
    expect(set1).toHaveBeenCalledWith({}, 'uFxKind', 1);
    expect(set1).toHaveBeenCalledWith({}, 'uFxAmount', 0.8);
    expect(set1).toHaveBeenCalledWith({}, 'uFxVariant', 1);
    expect(set1).toHaveBeenCalledWith({}, 'uFxSeed', 0.25);
    for (const [kind, code] of [
      ['glitch', 2],
      ['echo', 3],
      ['radial', 4],
    ] as const) {
      bind(kind);
      expect(set1).toHaveBeenCalledWith({}, 'uFxKind', code);
    }
  });

  it('drops itself from the host data while a transition is drawn', () => {
    const bag = { [SHOT_FX]: extras(), other: 1 };
    expect(withoutShotFx(bag)).toEqual({ other: 1 });
    expect(withoutShotFx(undefined)).toEqual({});
    expect(bag[SHOT_FX]).toBeDefined();
  });
});
