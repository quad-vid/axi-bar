import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCENES } from '../content/scenes';
import { GlError } from './gl';
import { WINDOWS_EFFECT, windowsEffect, type WindowsExtras } from './host-effects';
import { SHOT_FX, type ShotFxExtras } from './effects';
import { Renderer, type RenderState } from './renderer';
import { SCENE_SHADERS } from '../shaders/scene-shaders';
import { LOOKS } from '../content/scenes';
import { TargetPool } from './targets';
import { transitionKinds, transitionProgram } from './transition-programs';
import { fakeWebGl, stubCanvas } from '../__tests__/harness';

afterEach(() => {
  vi.restoreAllMocks();
});

const windowsExtras = (on: boolean, life = 0.4): WindowsExtras => ({
  on,
  windows: new Float32Array(48),
  count: 1,
  focused: 0,
  shock: [0.5, 0.5, life],
  light: [0.5, 1],
  pixelRatio: 1.25,
});

const state = (patch: Partial<RenderState> = {}): RenderState => ({
  time: 1,
  shotTime: 0.5,
  scene: 'mech',
  seed: 0.3,
  variant: 1,
  pace: 1,
  bass: 0.5,
  mid: 0.5,
  high: 0.5,
  level: 0.5,
  kick: 0.5,
  snare: 0,
  hat: 0,
  beatPhase: 0.2,
  energy: 1,
  bands: new Float32Array(48).fill(0.5),
  punch: 0,
  flash: 0,
  effects: { [WINDOWS_EFFECT]: windowsExtras(true) },
  ...patch,
});

describe('Renderer', () => {
  it('has a shader and a look for every scene', () => {
    for (const scene of SCENES) {
      expect(SCENE_SHADERS[scene]).toMatch(/^#version 300 es/);
      expect(SCENE_SHADERS[scene]).toContain('outColor');
      expect(LOOKS[scene]).toBeDefined();
    }
  });

  it('runs the whole pipeline: scene, trails, bloom, streak, post', () => {
    const gl = fakeWebGl();
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    r.post.add(windowsEffect());
    r.resize(1920, 1080, 0.5);
    expect(r.isScaled(0.5)).toBe(true);
    expect(r.isScaled(0.75)).toBe(false);
    for (const scene of SCENES) expect(r.prepare(scene)).toBe(true);
    r.render(state());
    r.render(state({ scene: 'city', effects: { [WINDOWS_EFFECT]: windowsExtras(false, 0) } }));
    const calls = (gl as unknown as { calls: string[] }).calls;
    // Nine passes a frame: scene, trail, bright + 2 blurs, bright + 2 streak blurs, post.
    expect(calls.filter((c) => c === 'drawArrays')).toHaveLength(18);
    r.resize(1920, 1080, 0.5);
    r.resize(1280, 720, 0.35);
    r.dispose();
    expect(calls).toContain('deleteProgram');
  });

  it('reports shader compile errors with the program name', () => {
    stubCanvas(fakeWebGl({ failCompile: true }));
    expect(() => new Renderer(document.createElement('canvas'))).toThrow(GlError);
  });

  it('fails clearly without WebGL2', () => {
    stubCanvas(null);
    expect(() => new Renderer(document.createElement('canvas'))).toThrow(/WebGL2/);
  });

  it('draws nothing before it has a size', () => {
    const gl = fakeWebGl();
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    r.render(state());
    expect((gl as unknown as { calls: string[] }).calls).not.toContain('drawArrays');
  });

  it('renders both shots and mixes them during a dissolve', () => {
    const gl = fakeWebGl();
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    r.resize(640, 360, 0.5);
    r.render(
      state({ from: { scene: 'city', seed: 0.1, variant: 0, pace: 1, shotTime: 2 }, mix: 0.4 }),
    );
    const calls = (gl as unknown as { calls: string[] }).calls;
    // Nine passes, plus the outgoing scene and the dissolve.
    expect(calls.filter((c) => c === 'drawArrays')).toHaveLength(11);
    r.render(
      state({ from: { scene: 'city', seed: 0.1, variant: 0, pace: 1, shotTime: 2 }, mix: 1 }),
    );
    expect(calls.filter((c) => c === 'drawArrays')).toHaveLength(20);
  });

  it('mixes with the program of the transition kind, and cuts with a warning on an unknown one', () => {
    const gl = fakeWebGl();
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    const warnings: string[] = [];
    r.warn = (m) => warnings.push(m);
    r.resize(640, 360, 0.5);
    const from = { scene: 'city', seed: 0.1, variant: 0, pace: 1, shotTime: 2 } as const;
    const draws = (): number =>
      (gl as unknown as { calls: string[] }).calls.filter((c) => c === 'drawArrays').length;
    r.render(state({ from, mix: 0.4, transition: { kind: 'glitch' } }));
    expect(draws()).toBe(11);
    r.render(state({ from, mix: 0.4, transition: { kind: 'cut' } }));
    expect(draws()).toBe(20);
    r.render(state({ from, mix: 0.4, transition: { kind: 'wormhole' } }));
    r.render(state({ from, mix: 0.4, transition: { kind: 'wormhole' } }));
    expect(draws()).toBe(38);
    expect(warnings).toEqual(['bga: unknown transition "wormhole", cutting instead']);
  });

  it('compiles the transition programs ahead of time, so the first transition never compiles', () => {
    const gl = fakeWebGl();
    const sources: string[] = [];
    (gl as unknown as Record<string, unknown>).shaderSource = (_s: unknown, src: string) =>
      sources.push(src);
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    r.resize(640, 360, 0.5);
    for (const scene of ['mech', 'city'] as const) r.prepare(scene);
    expect(r.prepareTransition('cut')).toBe(true);
    for (const kind of transitionKinds().filter((k) => k !== 'cut')) {
      expect(r.prepareTransition(kind)).toBe(true);
    }
    expect(r.prepareTransition('wormhole')).toBe(false);
    const kinds = ['glitch', 'dissolve', 'mosaic', 'grid'];
    const own = (kind: string): string[] =>
      sources.filter((src) => src === transitionProgram(kind)?.shader);
    const from = { scene: 'city', seed: 0.1, variant: 0, pace: 1, shotTime: 2 } as const;
    const calls = (gl as unknown as { calls: string[] }).calls;
    const draws = (): number => calls.filter((c) => c === 'drawArrays').length;
    for (const kind of kinds) {
      expect(own(kind)).toHaveLength(1);
      const before = draws();
      r.render(state({ from, mix: 0.4, transition: { kind } }));
      expect(own(kind)).toHaveLength(1);
      expect(draws() - before).toBe(11);
    }
  });

  it('draws the shot effect only on an idle shot, never under a drawn transition', () => {
    const gl = fakeWebGl();
    const sources: string[] = [];
    (gl as unknown as Record<string, unknown>).shaderSource = (_s: unknown, src: string) =>
      sources.push(src);
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    r.resize(640, 360, 0.5);
    const fx: ShotFxExtras = { kind: 'kaleido', amount: 1, variant: 2, seed: 0.5 };
    const from = { scene: 'city', seed: 0.1, variant: 0, pace: 1, shotTime: 2 } as const;
    const withFx = (): boolean => sources.some((src) => src.includes('uFxKind'));
    r.render(
      state({ from, mix: 0.4, transition: { kind: 'dissolve' }, effects: { [SHOT_FX]: fx } }),
    );
    expect(withFx()).toBe(false);
    r.render(state({ from, mix: 1, effects: { [SHOT_FX]: fx } }));
    expect(withFx()).toBe(true);
  });

  it('logs a transition that fails to compile and cuts instead of crashing', () => {
    const gl = fakeWebGl();
    let failing = false;
    (gl as unknown as Record<string, unknown>).getShaderParameter = () => !failing;
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    const warnings: string[] = [];
    r.warn = (m) => warnings.push(m);
    r.resize(640, 360, 0.5);
    r.prepare('mech');
    r.prepare('city');
    r.render(state());
    failing = true;
    expect(r.prepareTransition('glitch')).toBe(false);
    expect(r.prepareTransition('glitch')).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/glitch/);
    const draws = (): number =>
      (gl as unknown as { calls: string[] }).calls.filter((c) => c === 'drawArrays').length;
    const from = { scene: 'city', seed: 0.1, variant: 0, pace: 1, shotTime: 2 } as const;
    expect(() => r.render(state({ from, mix: 0.4, transition: { kind: 'glitch' } }))).not.toThrow();
    // Nine passes of the warm-up frame and nine of the cut: no outgoing scene and no mix.
    expect(draws()).toBe(18);
  });

  it('returns its pooled targets after a render, also when a pass throws mid-frame', () => {
    const gl = fakeWebGl();
    stubCanvas(gl);
    const pool = new TargetPool(gl, false);
    const r = new Renderer(document.createElement('canvas'), { pool });
    r.resize(640, 360, 0.5);
    const held = pool.inUse;
    const from = { scene: 'city', seed: 0.1, variant: 0, pace: 1, shotTime: 2 } as const;
    r.render(state({ from, mix: 0.4 }));
    expect(pool.inUse).toBe(held);
    r.prepare('mech');
    r.prepare('city');
    // The second draw of the frame (the outgoing scene) throws, with targets already acquired.
    let draws = 0;
    (gl as unknown as Record<string, unknown>).drawArrays = () => {
      if (++draws === 2) throw new Error('draw failed');
    };
    expect(() => r.render(state({ from, mix: 0.4 }))).toThrow('draw failed');
    expect(pool.inUse).toBe(held);
    (gl as unknown as Record<string, unknown>).drawArrays = () => undefined;
    r.render(state({ from, mix: 0.4 }));
    expect(pool.inUse).toBe(held);
  });

  it('accepts a ready WebGL2 context without asking a canvas for one', () => {
    const gl = fakeWebGl();
    const spy = stubCanvas(null).spy;
    const r = new Renderer(gl);
    r.resize(640, 360, 0.5);
    r.render(state());
    expect(spy).not.toHaveBeenCalled();
    expect((gl as unknown as { calls: string[] }).calls).toContain('drawArrays');
  });

  it('accepts an OffscreenCanvas-like surface', () => {
    const gl = fakeWebGl();
    const getContext = vi.fn(() => gl);
    const surface = { getContext } as unknown as OffscreenCanvas;
    const r = new Renderer(surface);
    r.resize(640, 360, 0.5);
    r.render(state());
    expect(getContext).toHaveBeenCalledWith('webgl2', expect.any(Object));
  });

  it('spends one pass less when no look or host effect needs it (cost follows what is on)', () => {
    const gl = fakeWebGl();
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    r.post.add(windowsEffect());
    r.resize(640, 360, 0.5);
    const draws = (): number =>
      (gl as unknown as { calls: string[] }).calls.filter((c) => c === 'drawArrays').length;
    // scene, trail, 6 bloom/streak, composite: the windows and the CRT are fused, never extra passes.
    r.render(state({ scene: 'crt' }));
    expect(draws()).toBe(9);
    r.render(state({ scene: 'mech', effects: {} }));
    expect(draws()).toBe(18);
  });

  it('compiles no window code while the host has them off', () => {
    const gl = fakeWebGl();
    const sources: string[] = [];
    (gl as unknown as Record<string, unknown>).shaderSource = (_s: unknown, src: string) =>
      sources.push(src);
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    r.post.add(windowsEffect());
    r.resize(640, 360, 0.5);
    r.render(state({ effects: { [WINDOWS_EFFECT]: windowsExtras(false, 0) } }));
    expect(sources.some((src) => src.includes('uWindows'))).toBe(false);
    r.render(state());
    expect(sources.some((src) => src.includes('uWindows'))).toBe(true);
  });

  it('draws a cut with the incoming look when the transition program is unknown', () => {
    const gl = fakeWebGl();
    const sources: string[] = [];
    (gl as unknown as Record<string, unknown>).shaderSource = (_s: unknown, src: string) =>
      sources.push(src);
    stubCanvas(gl);
    const r = new Renderer(document.createElement('canvas'));
    r.warn = () => undefined;
    r.resize(640, 360, 0.5);
    const from = { scene: 'crt', seed: 0.1, variant: 0, pace: 1, shotTime: 2 } as const;
    // The crt look (scanlines) is only in a composite for the outgoing scene during a real transition.
    r.render(
      state({ scene: 'mech', effects: {}, from, mix: 0.1, transition: { kind: 'wormhole' } }),
    );
    expect(sources.some((src) => src.includes('uCrt'))).toBe(false);
  });

  describe('post composite failures', () => {
    /** A context whose fragment shaders compile unless their source matches. */
    function failing(when: (src: string) => boolean) {
      const gl = fakeWebGl();
      const sources = new WeakMap<object, string>();
      const raw = gl as unknown as Record<string, unknown>;
      raw.shaderSource = (shader: object, src: string) => sources.set(shader, src);
      raw.getShaderParameter = (shader: object) => !when(sources.get(shader) ?? '');
      return gl;
    }
    const isComposite = (src: string): boolean => src.includes('uImage') && src.includes('uFlash');

    it('throws from the constructor when the base composite is broken', () => {
      stubCanvas(failing(isComposite));
      expect(() => new Renderer(document.createElement('canvas'))).toThrow(GlError);
    });

    it('logs a later variant failure once and draws black instead of throwing', () => {
      const gl = failing((src) => isComposite(src) && src.includes('uWindows'));
      stubCanvas(gl);
      const r = new Renderer(document.createElement('canvas'));
      r.post.add(windowsEffect());
      const warnings: string[] = [];
      r.warn = (m) => warnings.push(m);
      r.resize(640, 360, 0.5);
      expect(() => {
        r.render(state());
        r.render(state());
        r.render(state());
      }).not.toThrow();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(/post/);
      // The base variant still renders.
      r.render(state({ effects: {} }));
      expect(warnings).toHaveLength(1);
    });

    it('does not fail a good scene because of a composite error', () => {
      const gl = failing((src) => isComposite(src) && src.includes('uWindows'));
      stubCanvas(gl);
      const r = new Renderer(document.createElement('canvas'));
      r.post.add(windowsEffect());
      const warnings: string[] = [];
      r.warn = (m) => warnings.push(m);
      r.resize(640, 360, 0.5);
      expect(() => r.prepare('mech', { [WINDOWS_EFFECT]: windowsExtras(true) })).not.toThrow();
      expect(r.prepare('mech')).toBe(true);
      expect(warnings).toHaveLength(1);
    });

    it('still fails a scene whose own program does not compile', () => {
      const gl = failing((src) => src.includes('uShotT') && !isComposite(src));
      stubCanvas(gl);
      const r = new Renderer(document.createElement('canvas'));
      expect(() => r.prepare('mech')).toThrow(GlError);
    });
  });
});
