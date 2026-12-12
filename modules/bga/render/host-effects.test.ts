import { describe, expect, it } from 'vitest';
import { MAX_WINDOWS, WINDOWS_EFFECT, windowsEffect, type WindowsExtras } from './host-effects';
import { PALETTE } from '../content/theme';
import { LOOKS, validateParams } from '../content/scenes';
import type { PostFrame } from './post';

const extras = (on: boolean, life = 0): WindowsExtras => ({
  on,
  windows: new Float32Array(MAX_WINDOWS * 4),
  count: 1,
  focused: 0,
  shock: [0.5, 0.5, life],
  light: [0.5, 1],
  pixelRatio: 1,
});

const frame = (e: WindowsExtras | undefined): PostFrame => ({
  time: 0,
  flash: 0,
  kick: 0,
  bass: 0,
  level: 0,
  width: 640,
  height: 360,
  look: LOOKS.mech,
  palette: PALETTE,
  extras: e ? { [WINDOWS_EFFECT]: e } : {},
});

describe('windowsEffect', () => {
  it('is active only while the windows are on or a shockwave is still fading', () => {
    const fx = windowsEffect();
    expect(fx.active?.(frame(extras(true)))).toBe(true);
    expect(fx.active?.(frame(extras(false)))).toBe(false);
    expect(fx.active?.(frame(extras(false, 0.4)))).toBe(true);
    expect(fx.active?.(frame(undefined))).toBe(false);
  });

  it('declares valid params and fused hooks for the warp and the light', () => {
    const fx = windowsEffect();
    expect(() => {
      validateParams('windows', fx.params);
    }).not.toThrow();
    expect(Object.keys(fx.hooks).sort()).toEqual(['decl', 'light', 'warp']);
  });
});
