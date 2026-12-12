import { describe, expect, it } from 'vitest';
import {
  registerTransition,
  transitionProgram,
  unregisterTransition,
} from '../render/transition-programs';
import {
  CUT,
  EASINGS,
  ease,
  inSeconds,
  isKnownKind,
  resolveSpec,
  transitionSeconds,
  validateSpec,
  type TransitionSpec,
} from './transitions';

const spec = (patch: Partial<TransitionSpec> = {}): TransitionSpec => ({
  kind: 'dissolve',
  beats: 2,
  min: 1,
  max: 3,
  easing: 'linear',
  params: {},
  ...patch,
});

describe('easing', () => {
  it('maps 0 to 0 and 1 to 1, and clamps outside', () => {
    for (const name of Object.keys(EASINGS) as (keyof typeof EASINGS)[]) {
      expect(ease(name, 0)).toBe(0);
      expect(ease(name, 1)).toBe(1);
      expect(ease(name, -3)).toBe(0);
      expect(ease(name, 4)).toBe(1);
    }
  });

  it('keeps linear untouched (so a dissolve looks as it always did)', () => {
    expect(ease('linear', 0.37)).toBe(0.37);
  });

  it('shapes the others', () => {
    expect(ease('easeIn', 0.5)).toBeLessThan(0.5);
    expect(ease('easeOut', 0.5)).toBeGreaterThan(0.5);
    expect(ease('easeInOut', 0.5)).toBeCloseTo(0.5);
    expect(ease('easeInOut', 0.25)).toBeLessThan(0.25);
  });
});

describe('duration', () => {
  it('turns beats into seconds at a trusted tempo, clamped to min..max', () => {
    // 120 BPM: 0.5 s a beat.
    expect(transitionSeconds(spec({ beats: 4 }), { bpm: 120, trusted: true })).toBe(2);
    expect(transitionSeconds(spec({ beats: 1 }), { bpm: 120, trusted: true })).toBe(1);
    expect(transitionSeconds(spec({ beats: 16 }), { bpm: 120, trusted: true })).toBe(3);
    expect(transitionSeconds(spec({ beats: 4 }), { bpm: 60, trusted: true })).toBe(3);
  });

  it('counts half a second a beat without a trusted tempo', () => {
    expect(transitionSeconds(spec({ beats: 4 }), { bpm: 200, trusted: false })).toBe(2);
    expect(transitionSeconds(spec({ beats: 100 }), { bpm: 0, trusted: false })).toBe(3);
  });

  it('resolves a spec into a transition', () => {
    expect(
      resolveSpec(spec({ easing: 'easeIn', params: { a: 1 } }), { bpm: 120, trusted: true }),
    ).toEqual({
      kind: 'dissolve',
      seconds: 1,
      easing: 'easeIn',
      params: { a: 1 },
    });
    expect(CUT).toMatchObject({ kind: 'cut', seconds: 0 });
  });
});

describe('transition registry', () => {
  it('registers cut without a pass, and dissolve, glitch and Mosaic as two-input passes', () => {
    expect(transitionProgram('cut')).toMatchObject({ kind: 'cut', shader: null });
    for (const kind of ['dissolve', 'glitch', 'mosaic']) {
      const p = transitionProgram(kind);
      expect(p?.shader).toMatch(/^#version 300 es/);
      for (const u of ['uFrom', 'uTo', 'uProgress']) expect(p?.shader).toContain(u);
    }
  });

  it.each(['mosaic', 'grid'])(
    'recognizes %s in the core and preserves its built-in program',
    (kind) => {
      expect(validateSpec(spec({ kind }))).toEqual([]);
      expect(() => unregisterTransition(kind)).toThrow(/built in/);
    },
  );

  it('uses cell coordinates only for the diagonal reveal, sampling either shot at the original UV', () => {
    const src = transitionProgram('grid')?.shader;
    expect(src).toMatch(/uProgress <= 0\.\) \{ outColor = texture\(uFrom, uv\); return; \}/);
    expect(src).toMatch(/uProgress >= 1\.\) \{ outColor = texture\(uTo, uv\); return; \}/);
    expect(src).toContain('vec2 uv = gl_FragCoord.xy / uRes;');
    expect(src).toContain('floor(');
    expect(src).toContain('cell.x + cell.y');
    expect(src).toMatch(/uProgress >= threshold\s*\? texture\(uTo, uv\) : texture\(uFrom, uv\)/);
  });

  it('keeps the dissolve math of the old shader', () => {
    const src = transitionProgram('dissolve')!.shader!;
    expect(src).toContain('smoothstep(n - .35, n + .35, uProgress * 1.7 - .35)');
    expect(src).toContain('c.r += .12 * sin(3.14159 * uProgress)');
  });

  it('registers the Backrooms kinds: a plain crossfade, a dip through a tone and a frame stutter', () => {
    for (const kind of ['crossfade', 'dip', 'stutter']) {
      expect(validateSpec(spec({ kind }))).toEqual([]);
      expect(() => unregisterTransition(kind)).toThrow(/built in/);
      const src = transitionProgram(kind)!.shader!;
      for (const u of ['uFrom', 'uTo', 'uProgress']) expect(src).toContain(u);
    }
    // A plain linear mix, nothing else.
    expect(transitionProgram('crossfade')!.shader).toContain(
      'mix(texture(uFrom, uv), texture(uTo, uv), clamp(uProgress, 0., 1.))',
    );
    expect(transitionProgram('dip')!.params.uTone).toMatchObject({ min: 0, max: 1, default: 0 });
    // Frames flicker at the reference's 24 per second by default, and the incoming shot holds the end.
    expect(transitionProgram('stutter')!.params.uRate).toMatchObject({ default: 24 });
    expect(transitionProgram('stutter')!.shader).toContain('p >= .9 ? texture(uTo, uv)');
  });

  it('knows nothing about an unknown kind', () => {
    expect(transitionProgram('wormhole')).toBeUndefined();
  });

  it('validates specs: unknown kind, unknown easing, bad range', () => {
    expect(validateSpec(spec())).toEqual([]);
    expect(validateSpec(spec({ kind: 'wormhole' })).join()).toMatch(/unknown transition kind/);
    expect(validateSpec(spec({ easing: 'bounce' as never })).join()).toMatch(/easing/);
    expect(validateSpec(spec({ min: 3, max: 1 })).join()).toMatch(/min/);
    expect(validateSpec(spec({ beats: -1 })).join()).toMatch(/beats/);
  });

  it('rejects a duplicate, a missing uniform and a bad param', () => {
    expect(() => registerTransition({ kind: 'dissolve', shader: 'x', params: {} })).toThrow(
      /duplicate/,
    );
    expect(() =>
      registerTransition({ kind: 'nouniforms', shader: '#version 300 es', params: {} }),
    ).toThrow(/uFrom/);
    const shader = '#version 300 es\nuniform sampler2D uFrom, uTo; uniform float uProgress;';
    expect(() =>
      registerTransition({
        kind: 'badparam',
        shader,
        params: { k: { type: 'float', min: 0, max: 1, default: 2, step: 0.1, label: 'k' } },
      }),
    ).toThrow(/default/);
  });

  it('accepts a new kind and resolves it', () => {
    const shader = '#version 300 es\nuniform sampler2D uFrom, uTo; uniform float uProgress;';
    registerTransition({ kind: 'wipe-test', shader, params: {} });
    try {
      expect(transitionProgram('wipe-test')?.shader).toBe(shader);
      expect(isKnownKind('wipe-test')).toBe(true);
      expect(validateSpec(spec({ kind: 'wipe-test' }))).toEqual([]);
    } finally {
      unregisterTransition('wipe-test');
    }
    expect(transitionProgram('wipe-test')).toBeUndefined();
    expect(isKnownKind('wipe-test')).toBe(false);
  });

  it('keeps the built-in kinds', () => {
    expect(() => unregisterTransition('dissolve')).toThrow(/built in/);
    expect(inSeconds('dissolve', 1.2)).toEqual({
      kind: 'dissolve',
      seconds: 1.2,
      easing: 'linear',
      params: {},
    });
  });
});
