import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const visibleMock = vi.hoisted(() => vi.fn<(input: unknown) => boolean>(() => true));
vi.mock('./content/s3rl', async (original) => ({
  ...(await original<typeof import('./content/s3rl')>()),
  speakersVisible: visibleMock,
}));
import { SCENE_SHADERS } from './shaders/scene-shaders';
import { SCENES } from './content/scenes';
import { mountStage } from './stage';
import { transitionKinds, transitionProgram } from './render/transition-programs';
import { fakeCtx, fakeWebGl, stubCanvas } from './__tests__/harness';
import type { StageContext } from '../../core/sdk/types';

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    frames.push(cb);
    return frames.length;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

let clock = 0;
function step(n: number, ms = 17): void {
  for (let i = 0; i < n; i++) {
    clock += ms;
    vi.spyOn(performance, 'now').mockReturnValue(clock);
    const cb = frames.shift();
    cb?.(clock);
  }
}

const spectrum = (t: number, level: number) => ({
  t,
  rms: level,
  peak: level,
  silent: level === 0,
  sampleRate: 48000,
  bands: Array.from({ length: 48 }, () => level),
});

const desktop = (workspace: string, focus: string) => ({
  currentMonitor: { x: 0, y: 0, width: 1920, height: 1080 },
  displayedWorkspace: {
    name: workspace,
    children: [
      {
        id: 'a',
        type: 'window',
        x: 0,
        y: 0,
        width: 960,
        height: 1080,
        hasFocus: focus === 'a',
        processName: 'a.exe',
      },
      {
        id: 'b',
        type: 'window',
        x: 960,
        y: 0,
        width: 960,
        height: 1080,
        hasFocus: focus === 'b',
        processName: 'b.exe',
      },
    ],
  },
});

describe('mountStage', () => {
  it('renders frames from the spectrum, reacts to windows and commands, and cleans up', () => {
    const gl = fakeWebGl();
    stubCanvas(gl);
    const h = fakeCtx({ quality: 'low' });
    const target = document.createElement('div');
    const dispose = mountStage(target, h.ctx as unknown as StageContext);
    expect(target.querySelectorAll('canvas')).toHaveLength(2);
    h.output('media').set({
      currentSession: { title: 'Insanity to Chariot', artist: 'Blue Cort' },
    });
    h.output('glazewm').set(desktop('1', 'a'));
    for (let i = 0; i < 240; i++) {
      h.output('spectrum').set(spectrum(i * 16.7, i % 25 < 3 ? 0.9 : 0.4));
      if (i % 4 === 0) step(1);
    }
    h.output('glazewm').set(desktop('1', 'b'));
    h.output('glazewm').set(desktop('2', 'b'));
    h.deliver('cmd', { action: 'next' });
    h.deliver('cmd', { action: 'flash' });
    h.deliver('cmd', { action: 'lock', scene: 'city' });
    h.deliver('cmd', { action: 'lock', scene: 'nope' });
    h.deliver('cmd', null);
    h.deliver('cmd', { action: 'close' });
    expect(h.ctx.closeStage).toHaveBeenCalledTimes(1);
    h.changeSettings({ quality: 'high', windows: false, fps: '30' });
    step(30);
    h.tick();
    const state = h.emitted.find((e) => e.topic === 'state')?.data as {
      running: boolean;
      meter: number[];
    };
    expect(state.running).toBe(true);
    expect(state.meter).toHaveLength(8);
    const calls = (gl as unknown as { calls: string[] }).calls;
    expect(calls.filter((c) => c === 'drawArrays').length).toBeGreaterThan(20);
    dispose();
    expect(h.emitted.at(-1)).toEqual({ topic: 'state', data: { running: false, monitor: null } });
    expect(target.querySelectorAll('canvas')).toHaveLength(0);
  });

  it('warms up every transition program (but cut) before any transition is rendered', () => {
    const gl = fakeWebGl();
    const sources: string[] = [];
    (gl as unknown as Record<string, unknown>).shaderSource = (_s: unknown, src: string) =>
      sources.push(src);
    stubCanvas(gl);
    const h = fakeCtx();
    const dispose = mountStage(document.createElement('div'), h.ctx as unknown as StageContext);
    const has = (kind: string): boolean => sources.includes(transitionProgram(kind)!.shader!);
    expect(has('glitch')).toBe(false);
    // One program a frame: the scenes first, then the transitions.
    step(SCENES.length + transitionKinds().length);
    expect(has('dissolve')).toBe(true);
    expect(has('glitch')).toBe(true);
    dispose();
  });

  it('compiles only the chosen collection at start, and switches collection live', () => {
    const gl = fakeWebGl();
    const sources: string[] = [];
    (gl as unknown as Record<string, unknown>).shaderSource = (_s: unknown, src: string) =>
      sources.push(src);
    stubCanvas(gl);
    const h = fakeCtx();
    const dispose = mountStage(document.createElement('div'), h.ctx as unknown as StageContext);
    step(SCENES.length + transitionKinds().length);
    // The default collection's scenes compile, the Backrooms ones wait until it is chosen.
    expect(sources).toContain(SCENE_SHADERS.mech);
    expect(sources).not.toContain(SCENE_SHADERS.rooms);
    h.tick();
    expect(h.emitted.findLast((e) => e.topic === 'state')?.data).toMatchObject({
      collection: 'default',
    });
    h.changeSettings({ collection: 'backrooms' });
    // One program a frame (its pool, the sequence scenes already compiled are skipped), then the switch.
    step(SCENES.length);
    expect(sources).toContain(SCENE_SHADERS.rooms);
    expect(sources).toContain(SCENE_SHADERS.doorway);
    h.tick();
    expect(h.emitted.findLast((e) => e.topic === 'state')?.data).toMatchObject({
      collection: 'backrooms',
    });
    dispose();
  });

  it('feeds silence when the spectrum goes quiet, and slows down', () => {
    const gl = fakeWebGl();
    stubCanvas(gl);
    const h = fakeCtx();
    const dispose = mountStage(document.createElement('div'), h.ctx as unknown as StageContext);
    step(3, 2000);
    h.tick();
    expect(h.emitted.find((e) => e.topic === 'state')?.data).toMatchObject({
      section: 'silence',
      scene: 'black',
    });
    dispose();
  });

  it('logs and gives up without WebGL2', () => {
    stubCanvas(null);
    const h = fakeCtx();
    const dispose = mountStage(document.createElement('div'), h.ctx as unknown as StageContext);
    expect(h.ctx.log.error).toHaveBeenCalledWith(expect.stringMatching(/WebGL2/));
    dispose();
  });
});

/** A 2D context whose gradients are inert objects (the speakers build them). */
function rich2d(): CanvasRenderingContext2D {
  const gradient = { addColorStop: () => undefined };
  const props: Record<string | symbol, unknown> = {};
  return new Proxy(props, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'string' && prop.startsWith('create')) return () => gradient;
      if (prop === 'measureText') return (t: string) => ({ width: t.length * 10 });
      return () => undefined;
    },
    set(target, prop, value: unknown) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function mountS3rl(settings: Record<string, unknown> = { collection: 's3rl' }) {
  const gl = fakeWebGl();
  const { spy } = stubCanvas(gl);
  spy.mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    if (kind === 'webgl2') return gl;
    return kind === '2d' ? rich2d() : null;
  } as never);
  const h = fakeCtx(settings);
  const target = document.createElement('div');
  const dispose = mountStage(target, h.ctx as unknown as StageContext);
  return { h, target, dispose };
}

const speakersCanvas = (target: HTMLElement): HTMLCanvasElement | undefined =>
  target.querySelectorAll('canvas')[2];

describe('speakers layer', () => {
  beforeEach(() => {
    visibleMock.mockReset();
    visibleMock.mockReturnValue(true);
  });

  it('exists only for a collection with speakers, on top of the GL canvas and the overlay', () => {
    const plain = mountS3rl({});
    expect(plain.target.querySelectorAll('canvas')).toHaveLength(2);
    plain.dispose();
    const s3rl = mountS3rl();
    const canvases = s3rl.target.querySelectorAll('canvas');
    expect(canvases).toHaveLength(3);
    // The speakers are the topmost layer: nothing of a scene or the overlay draws over them (L17).
    expect(s3rl.target.lastElementChild).toBe(canvases[2]);
    expect(canvases[2]!.style.display).toBe('none');
    expect(canvases[2]!.style.pointerEvents).toBe('none');
    expect(canvases[1]!.style.pointerEvents).toBe('none');
    s3rl.dispose();
  });

  it('starts hidden and shows or hides only on a cut, with no fade', () => {
    const { h, target, dispose } = mountS3rl();
    const layer = speakersCanvas(target)!;
    expect(layer.style.display).toBe('none');
    h.output('media').set({ currentSession: { title: 'Tridactyl', artist: 'S3RL' } });
    h.deliver('cmd', { action: 'next' });
    h.output('spectrum').set(spectrum(0, 0.6));
    step(2);
    expect(visibleMock).toHaveBeenCalled();
    expect(layer.style.display).toBe('block');
    expect(layer.style.opacity).toBe('');
    expect(layer.style.transition).toBe('');
    // The schedule says away, but nothing cuts: the speakers stay.
    visibleMock.mockReturnValue(false);
    const calls = visibleMock.mock.calls.length;
    step(6);
    expect(visibleMock.mock.calls.length).toBe(calls);
    expect(layer.style.display).toBe('block');
    // A cut applies it, with the director's context.
    h.deliver('cmd', { action: 'next' });
    h.output('spectrum').set(spectrum(100, 0.6));
    step(2);
    expect(visibleMock.mock.calls.length).toBeGreaterThan(calls);
    expect(layer.style.display).toBe('none');
    const input = visibleMock.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(Object.keys(input).sort()).toEqual(
      ['hard', 'onBeat', 'prev', 'scene', 'section', 'seed', 'shotIndex'].sort(),
    );
    // Whether the director chose a hard cut for this change (a user "next" takes the grammar's transition too).
    expect(typeof input.hard).toBe('boolean');
    expect(input.prev).toBe(true);
    expect(input.shotIndex).toBeGreaterThanOrEqual(0);
    // And back on the next cut.
    visibleMock.mockReturnValue(true);
    h.deliver('cmd', { action: 'next' });
    h.output('spectrum').set(spectrum(200, 0.6));
    step(2);
    expect(layer.style.display).toBe('block');
    dispose();
  });

  it('counts shots from the track opening and seeds from the track', () => {
    const { h, dispose } = mountS3rl();
    h.output('media').set({ currentSession: { title: 'A', artist: 'B' } });
    for (let i = 0; i < 3; i++) {
      h.deliver('cmd', { action: 'next' });
      h.output('spectrum').set(spectrum(i * 100, 0.6));
      step(1);
    }
    const idx = visibleMock.mock.calls.map((c) => (c[0] as { shotIndex: number }).shotIndex);
    expect(idx.at(-1)! - idx.at(-2)!).toBe(1);
    const seed = (visibleMock.mock.calls.at(-1)![0] as { seed: number }).seed;
    h.output('media').set({ currentSession: { title: 'C', artist: 'D' } });
    h.deliver('cmd', { action: 'next' });
    h.output('spectrum').set(spectrum(1000, 0.6));
    step(1);
    const last = visibleMock.mock.calls.at(-1)![0] as { seed: number; shotIndex: number };
    expect(last.seed).not.toBe(seed);
    expect(last.shotIndex).toBe(0);
    dispose();
  });

  it('is removed when switching to a collection without speakers, and added on the way back', () => {
    const { h, target, dispose } = mountS3rl();
    expect(target.querySelectorAll('canvas')).toHaveLength(3);
    h.changeSettings({ collection: 'backrooms' });
    step(200);
    expect(target.querySelectorAll('canvas')).toHaveLength(2);
    h.changeSettings({ collection: 's3rl' });
    step(200);
    expect(target.querySelectorAll('canvas')).toHaveLength(3);
    dispose();
  });

  it('is removed on unmount', () => {
    const { target, dispose } = mountS3rl();
    dispose();
    expect(target.querySelectorAll('canvas')).toHaveLength(0);
  });
});
