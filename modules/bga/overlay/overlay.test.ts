import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Shot, TextCue } from '../engine/director';
import {
  captionText,
  FLY_S,
  flyOffset,
  MIN_TYPING_SHOT_S,
  osdClock,
  Overlay,
  typingClock,
  typingTime,
} from './overlay';
import { stubCanvas } from '../__tests__/harness';
import { BACKROOMS_TEXT } from '../content/backrooms';
import { resetFonts } from './fonts';
import { S3RL_TEXT } from '../content/s3rl';
import { ULTRAMARINE_TEXT } from '../content/theme';

afterEach(() => {
  vi.restoreAllMocks();
});

const shot = (scene: Shot['scene'], text: TextCue | null, serial = 1, variant = 0): Shot => ({
  serial,
  scene,
  variant,
  seed: 0.5,
  start: 0,
  pace: 1,
  text,
  extras: [],
  duration: Infinity,
});
const s = { level: 0.5, kick: 0.2, time: 3, shotTime: 2, flash: 0 };

function overlay() {
  const { contexts } = stubCanvas();
  const canvas = document.createElement('canvas');
  const o = new Overlay(canvas);
  o.resize(1920, 1080);
  return { o, canvas, ctx: contexts[0]! };
}

describe('Backrooms text', () => {
  it('types a caption, then stutters its last letter a bounded number of times', () => {
    const cue = { kind: 'caption', text: 'Exit', size: 'small', stutter: true } as const;
    expect(captionText(cue, 0)).toBe('');
    expect(captionText(cue, 0.1 + 2 / 14)).toBe('Ex');
    expect(captionText(cue, 0.1 + 4 / 14)).toBe('Exit');
    expect(captionText(cue, 0.1 + 4 / 14 + 0.5)).toBe('Exit' + 't'.repeat(9));
    expect(captionText(cue, 99)).toBe('Exit' + 't'.repeat(24));
    expect(captionText({ ...cue, stutter: false }, 99)).toBe('Exit');
    expect(typingTime(cue)).toBeCloseTo(0.1 + 4 / 14);
  });

  it('runs a camcorder clock in 12-hour time', () => {
    expect(osdClock(0)).toBe('AM 12:00:00');
    expect(osdClock(3 * 3600 + 14 * 60 + 7)).toBe('AM 3:14:07');
    expect(osdClock(13 * 3600 + 5)).toBe('PM 1:00:05');
    expect(osdClock(86400 + 61)).toBe('AM 12:01:01');
  });

  it('redraws the camcorder display every frame and themes the end card', () => {
    const { o, ctx } = overlay();
    const tape = shot('tape', { kind: 'osd', mode: 'PLAY', date: 'NOV. 29 1996', clock: 0 });
    o.draw(tape, s);
    const first = ctx.texts.length;
    expect(first).toBeGreaterThan(0);
    o.draw(tape, { ...s, shotTime: 3 });
    expect(ctx.texts.length).toBeGreaterThan(first);
    o.setTheme({ shadow: [0, 0, 0], end: [1, 0.5, 0], endSoft: [1, 1, 1] });
    ctx.texts.length = 0;
    o.draw(shot('endcard', { kind: 'end', text: 'Looping  to  Rooms' }, 9), s);
    expect(ctx.texts).toEqual(['Looping', 'to', 'Rooms']);
  });
});

describe('Overlay', () => {
  it('prints title cards on both sides', () => {
    const { o, ctx } = overlay();
    o.draw(
      shot('title', {
        kind: 'card',
        word: 'Chariot',
        index: '1',
        lines: ['a', 'b'],
        align: 'right',
      }),
      s,
    );
    o.draw(
      shot('title', { kind: 'card', word: 'Chariot', index: '2', lines: ['c'], align: 'left' }, 2),
      s,
    );
    expect(ctx.texts).toEqual(['Chariot:1', 'a', 'b', 'Chariot:2', 'c']);
  });

  it('types each preset text in, then draws a settled shot only once', () => {
    const { o, ctx } = overlay();
    const word = shot('whiteout', { kind: 'word', text: 'I n s', typed: true });
    o.draw(word, { ...s, shotTime: 0.05 });
    expect(ctx.texts.join('')).toBe('I');
    ctx.texts.length = 0;
    o.draw(word, { ...s, shotTime: 7 });
    expect(ctx.texts.join('')).toBe('I n s');
    o.draw(word, { ...s, shotTime: 8 });
    expect(ctx.texts.join('')).toBe('I n s');
    ctx.texts.length = 0;
    const hud = shot('smoke', { kind: 'hud', text: 'Last mutation:X', typed: true }, 2, 1);
    o.draw(hud, { ...s, shotTime: 0.1 });
    o.draw(hud, { ...s, shotTime: 1 });
    expect(ctx.texts).toEqual(['Last', 'Last mutation:X']);
  });

  it('draws the small index, the vertical lettering and the extras of a shot', () => {
    const { o, ctx } = overlay();
    const truss: Shot = {
      ...shot('truss', { kind: 'vertical', text: 'TOOL' }),
      extras: [{ kind: 'mini', word: 'Chariot', index: '3' }],
    };
    o.draw(truss, { ...s, shotTime: 3 });
    expect(ctx.texts).toEqual(['T', 'O', 'O', 'L', 'Chariot:3']);
    ctx.texts.length = 0;
    // Most text cuts in whole and is drawn once; typed text writes itself in.
    const still = shot('mech', { kind: 'subtitle', lines: ['abc', 'def'] }, 2);
    o.draw(still, { ...s, shotTime: 0.2 });
    o.draw(still, { ...s, shotTime: 0.3 });
    expect(ctx.texts).toEqual(['abc', 'def']);
    ctx.texts.length = 0;
    o.draw(shot('gauge', { kind: 'subtitle', lines: ['abc', 'def'], typed: true }, 3), {
      ...s,
      shotTime: 0.2,
    });
    expect(ctx.texts).toEqual(expect.arrayContaining(['ab', '']));
  });

  it('reads the real tempo on the gauge', () => {
    const { o, ctx } = overlay();
    o.draw(shot('gauge', null), { ...s, bpm: 174.4 });
    expect(ctx.texts).toContain('174 BPM');
  });

  it('draws the speedometer (blue and red), subtitles, ghost text and the end card', () => {
    const { o, ctx } = overlay();
    o.draw(shot('gauge', { kind: 'subtitle', lines: ['x', 'y', 'z'] }), s);
    expect(ctx.texts).toContain('VU');
    expect(ctx.texts).toEqual(expect.arrayContaining(['x', 'y', 'z', '50']));
    o.draw(shot('gauge', null, 2, 3), s);
    expect(ctx.texts).toContain('E3');
    o.draw(shot('crt', { kind: 'ghost', text: 'Blue Cort' }, 3), s);
    o.draw(shot('endcard', { kind: 'end', text: 'Insanity  to  Chariot' }, 4), s);
    o.draw(shot('endcard', { kind: 'end', text: 'Alone' }, 5), s);
    expect(ctx.texts.slice(-5)).toEqual(['Blue Cort', 'Insanity', 'to', 'Chariot', 'Alone']);
  });

  it('fades the text with the white flash', () => {
    const { o, canvas } = overlay();
    o.draw(shot('black', null), { ...s, flash: 1 });
    expect(canvas.style.opacity).toBe('0');
    o.draw(shot('black', null), { ...s, flash: 0.25 });
    expect(canvas.style.opacity).toBe('0.75');
    o.draw(shot('black', null), s);
    expect(canvas.style.opacity).toBe('1');
  });

  it('finishes typed text within the first half of its shot, or shows it whole when the shot is too short', () => {
    const sub: TextCue = {
      kind: 'subtitle',
      lines: ['a line of verse that is long', 'and another'],
      typed: true,
    };
    const natural = typingTime(sub);
    expect(typingClock(sub, 0.3, Infinity)).toBe(0.3);
    expect(typingClock(sub, 0.3, natural * 4)).toBe(0.3);
    // A one-beat shot at 180 BPM: the whole verse is written by its middle.
    const short = 60 / 180;
    expect(short).toBeLessThan(MIN_TYPING_SHOT_S);
    expect(typingClock(sub, 0, short)).toBe(Infinity);
    const twoBeats = 120 / 180;
    expect(typingClock(sub, twoBeats / 2, twoBeats)).toBeCloseTo(natural);
    const hud: TextCue = { kind: 'hud', text: 'x', typed: true };
    expect(typingTime(hud)).toBe(0.35);
    for (const cue of [
      { kind: 'card', word: 'W', index: '1', lines: ['ab'], align: 'left' },
      { kind: 'word', text: 'a b' },
      { kind: 'ghost', text: 'x' },
      { kind: 'mini', word: 'W', index: '2' },
      { kind: 'vertical', text: 'AB' },
      { kind: 'end', text: 'a  to  b' },
    ] as TextCue[]) {
      expect(typingTime(cue)).toBeGreaterThan(0);
    }
  });
});

/** Lets pending promise callbacks run. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

/** A 2D context that records its drawing operations with the state they were drawn in. */
interface Op {
  op: string;
  args: unknown[];
  font: string;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  shadowBlur: number;
  shadowColor: string;
  globalAlpha: number;
  textAlign: string;
}
interface Gradient {
  kind: 'linear' | 'radial';
  args: number[];
  stops: [number, string][];
  addColorStop(offset: number, color: string): void;
}

function recorder() {
  const ops: Op[] = [];
  const gradients: Gradient[] = [];
  const state: Record<string, unknown> = {
    font: '10px sans-serif',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    shadowBlur: 0,
    shadowColor: 'transparent',
    globalAlpha: 1,
    textAlign: 'left',
  };
  const stack: Record<string, unknown>[] = [];
  const gradient =
    (kind: Gradient['kind']) =>
    (...args: number[]): Gradient => {
      const g: Gradient = {
        kind,
        args,
        stops: [],
        addColorStop(offset, color) {
          g.stops.push([offset, color]);
        },
      };
      gradients.push(g);
      return g;
    };
  const ctx = new Proxy(state, {
    get(t, prop: string) {
      if (prop in t) return t[prop];
      if (prop === 'save') return () => stack.push({ ...t });
      if (prop === 'restore') return () => Object.assign(t, stack.pop());
      if (prop === 'measureText')
        return (text: string) => ({
          width: text.length * Number(/(\d+(?:\.\d+)?)px/u.exec(String(t.font))?.[1] ?? 10) * 0.7,
        });
      if (prop === 'createLinearGradient') return gradient('linear');
      if (prop === 'createRadialGradient') return gradient('radial');
      return (...args: unknown[]) => {
        ops.push({ op: prop, args, ...(structuredCloneLite(t) as Omit<Op, 'op' | 'args'>) });
      };
    },
    set(t, prop: string, value: unknown) {
      t[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops, gradients };
}
const structuredCloneLite = (t: Record<string, unknown>) => ({ ...t });

function lettered(theme = S3RL_TEXT) {
  const rec = recorder();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    return kind === '2d' ? rec.ctx : null;
  });
  const o = new Overlay(document.createElement('canvas'), theme);
  o.resize(1920, 1080);
  return { o, ...rec };
}

/** A FontFace stand-in whose load() resolves when the test says so. */
function fakeFonts() {
  const faces: { family: string; src: string; weight: unknown; finish: () => void }[] = [];
  const add = vi.fn();
  class FakeFace {
    constructor(
      public family: string,
      public src: string,
      public descriptors: { weight?: unknown },
    ) {}
    load(): Promise<FakeFace> {
      return new Promise((resolve) => {
        faces.push({
          family: this.family,
          src: this.src,
          weight: this.descriptors.weight,
          finish: () => resolve(this),
        });
      });
    }
  }
  vi.stubGlobal('FontFace', FakeFace);
  Object.defineProperty(document, 'fonts', { value: { add }, configurable: true });
  return { faces, add };
}

const card: TextCue = {
  kind: 'card',
  word: 'Chariot',
  index: '1',
  lines: ['Hands up', 'the lights are on'],
  align: 'left',
};
const lyric: TextCue = {
  kind: 'subtitle',
  lines: ['Faster than the city,', 'brighter than the stars,', 'louder than the night.'],
};
const flying: TextCue = { kind: 'word', text: 'get your' };
const fillsOf = (ops: Op[], text: string) =>
  ops.filter((x) => x.op === 'fillText' && x.args[0] === text);

describe('S3RL lettering', () => {
  afterEach(() => {
    resetFonts();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'fonts');
  });

  it('loads its two fonts lazily, never before the s3rl theme draws, and falls back until they are in', async () => {
    const { faces, add } = fakeFonts();
    const { o, ops } = lettered();
    expect(faces).toHaveLength(0);
    o.draw(shot('title', card), s);
    expect(faces.map((f) => [f.family, f.weight])).toEqual([
      ['S3RL Chrome', '900'],
      ['S3RL Wide', '400'],
    ]);
    expect(faces[0]!.src).toMatch(/fonts\/orbitron-black\.woff2/u);
    expect(faces[1]!.src).toMatch(/fonts\/audiowide\.woff2/u);
    // Not loaded yet: the first frame is drawn at once in the system faces.
    const fonts = ops.filter((x) => x.op === 'fillText').map((x) => x.font);
    expect(fonts.length).toBeGreaterThan(0);
    for (const f of fonts) expect(f).not.toContain('S3RL');
    expect(fonts[0]).toContain('Helvetica');
    // Loaded: the settled shot is redrawn without a new serial, now in the chrome face.
    ops.length = 0;
    faces[0]!.finish();
    faces[1]!.finish();
    await flush();
    expect(add).toHaveBeenCalledTimes(2);
    o.draw(shot('title', card), s);
    expect(
      ops.some(
        (x) => x.op === 'fillText' && x.font.includes('900') && x.font.includes('"S3RL Chrome"'),
      ),
    ).toBe(true);
    expect(ops.some((x) => x.op === 'fillText' && x.font.includes('"S3RL Wide"'))).toBe(true);
  });

  it('keeps drawing in the fallback faces when the fonts fail to load', () => {
    const { faces } = fakeFonts();
    const { o, ops } = lettered();
    o.draw(shot('title', card), s);
    expect(faces).toHaveLength(2);
    // (a failing load never throws out of the overlay)
    resetFonts();
    vi.stubGlobal('FontFace', undefined);
    expect(() => o.draw(shot('title', card, 2), s)).not.toThrow();
    expect(ops.some((x) => x.op === 'fillText')).toBe(true);
  });

  it('sets the title in chrome: gradient stops of the reference, outline stroked before the fill', () => {
    fakeFonts();
    const { o, ops, gradients } = lettered();
    o.draw(shot('title', card), s);
    const stroke = ops.findIndex((x) => x.op === 'strokeText' && x.args[0] === 'CHARIOT');
    const fill = ops.findIndex(
      (x) => x.op === 'fillText' && x.args[0] === 'CHARIOT' && typeof x.fillStyle === 'object',
    );
    expect(stroke).toBeGreaterThanOrEqual(0);
    expect(fill).toBeGreaterThan(stroke);
    expect(ops[stroke]!.strokeStyle).toBe('#120a3a');
    const px = Number(/(\d+)px/u.exec(ops[fill]!.font)![1]);
    expect(ops[stroke]!.lineWidth).toBeCloseTo(px * 0.06, 0);
    const g = ops[fill]!.fillStyle as Gradient;
    expect(g.kind).toBe('linear');
    expect(g.stops[0]).toEqual([0, '#a8e4ff']);
    expect(g.stops.at(-1)).toEqual([1, '#3a1c9c']);
    const horizon = g.stops.find(([, c]) => c === '#f4fbff')!;
    expect(horizon[0]).toBeGreaterThan(0.48);
    expect(horizon[0]).toBeLessThan(0.56);
    expect(g.stops.map(([o2]) => o2)).toEqual([...g.stops.map(([o2]) => o2)].sort((a, b) => a - b));
    expect(g.stops.some(([, c]) => c === '#6a4cf0')).toBe(true);
    // Vertical gradient over the cap height, and a specular flare (a radial gradient) on one letter.
    expect(g.args[0]).toBe(g.args[2]);
    expect(g.args[3]).toBeGreaterThan(g.args[1]!);
    expect(gradients.some((x) => x.kind === 'radial')).toBe(true);
    expect(
      ops.some((x) => x.op === 'strokeText' && x.args[0] === 'CHARIOT' && x.lineWidth < px * 0.03),
    ).toBe(true);
    expect(ops[stroke]!.shadowBlur).toBeGreaterThan(0);
  });

  it('flies the secondary words in from the right, easing to rest within the animation window', () => {
    expect(FLY_S).toBeGreaterThanOrEqual(0.25);
    expect(FLY_S).toBeLessThanOrEqual(0.35);
    let last = Infinity;
    for (const t of [0, 0.05, 0.1, 0.15, 0.2, 0.25, FLY_S]) {
      const off = flyOffset(t, 0, 1920);
      expect(off).toBeLessThan(last);
      last = off;
    }
    expect(flyOffset(0, 0, 1920)).toBeGreaterThan(300);
    expect(flyOffset(FLY_S, 0, 1920)).toBe(0);
    expect(flyOffset(99, 0, 1920)).toBe(0);
    // Staggered: the second word starts later.
    expect(flyOffset(0.05, 1, 1920)).toBeGreaterThan(flyOffset(0.05, 0, 1920));

    fakeFonts();
    const { o, ops } = lettered();
    const xs: number[] = [];
    for (const t of [0, 0.1, 0.2, 0.5]) {
      ops.length = 0;
      o.draw(shot('bloom', flying), { ...s, shotTime: t });
      const own = fillsOf(ops, 'get');
      // the word itself is the last copy, drawn over its trail
      xs.push(own.at(-1)!.args[1] as number);
    }
    expect(xs[0]!).toBeGreaterThan(xs[1]!);
    expect(xs[1]!).toBeGreaterThan(xs[2]!);
    expect(xs[2]!).toBeGreaterThan(xs[3]!);
    // Lowercase, lilac grey, blue glow.
    const word = fillsOf(ops, 'get').at(-1)!;
    expect(word.fillStyle).toBe('#c8c0dc');
    expect(word.shadowColor).toBe('#3a8cff');
    expect(word.shadowBlur).toBeGreaterThan(0);
  });

  it('trails the flying words with fading copies while they move, none once at rest', () => {
    fakeFonts();
    const { o, ops } = lettered();
    o.draw(shot('bloom', flying), { ...s, shotTime: 0.05 });
    const moving = fillsOf(ops, 'get');
    expect(moving.length).toBeGreaterThanOrEqual(3);
    const alphas = moving.map((x) => x.globalAlpha);
    expect(Math.min(...alphas.slice(0, -1))).toBeLessThan(alphas.at(-1)!);
    ops.length = 0;
    o.draw(shot('bloom', flying, 1), { ...s, shotTime: 1 });
    expect(fillsOf(ops, 'get')).toHaveLength(1);
  });

  it('keeps redrawing during the fly-in, then settles', () => {
    fakeFonts();
    const { o, ops } = lettered();
    const sh = shot('bloom', flying);
    o.draw(sh, { ...s, shotTime: 0.05 });
    ops.length = 0;
    o.draw(sh, { ...s, shotTime: 0.1 });
    expect(ops.length).toBeGreaterThan(0);
    o.draw(sh, { ...s, shotTime: 1 });
    o.draw(sh, { ...s, shotTime: 1.1 });
    ops.length = 0;
    o.draw(sh, { ...s, shotTime: 1.2 });
    expect(ops).toHaveLength(0);
  });

  it('prints lyrics as white wide caps with a crimson outline, inside the central band, two lines', () => {
    fakeFonts();
    const { o, ops } = lettered();
    o.draw(shot('mech', lyric), s);
    const fills = ops.filter((x) => x.op === 'fillText');
    expect(fills.map((x) => x.args[0])).toEqual([
      'FASTER THAN THE CITY,',
      'BRIGHTER THAN THE STARS,',
    ]);
    for (const f of fills) {
      expect(f.fillStyle).toBe('#ffffff');
      expect(f.textAlign).toBe('center');
      const i = ops.indexOf(f);
      const stroke = ops
        .slice(0, i)
        .findLast((x) => x.op === 'strokeText' && x.args[0] === f.args[0])!;
      expect(stroke.strokeStyle).toBe('#a0122a');
      expect(stroke.lineWidth).toBeCloseTo(1080 / 240, 1);
      const px = Number(/(\d+)px/u.exec(f.font)![1]);
      const width = String(f.args[0]).length * px * 0.7;
      const x = f.args[1] as number;
      expect(x - width / 2).toBeGreaterThanOrEqual(1920 * 0.22 - 1);
      expect(x + width / 2).toBeLessThanOrEqual(1920 * 0.78 + 1);
      expect(f.args[2] as number).toBeGreaterThan(1080 * 0.7);
    }
  });

  it('shrinks a long lyric line to fit between the speakers', () => {
    fakeFonts();
    const { o, ops } = lettered();
    const long = 'Everybody jump everybody scream and never come down tonight';
    o.draw(shot('mech', { kind: 'caption', text: long, size: 'small' }), s);
    const f = ops.find((x) => x.op === 'fillText')!;
    const px = Number(/(\d+)px/u.exec(f.font)![1]);
    expect(long.length * px * 0.7).toBeLessThanOrEqual(1920 * 0.56 + 1);
  });

  it('leaves the default and Backrooms themes as they were: no gradients, no S3RL fonts, no font loading', () => {
    const { faces } = fakeFonts();
    for (const theme of [ULTRAMARINE_TEXT, BACKROOMS_TEXT]) {
      const { o, ops, gradients } = lettered(theme);
      o.draw(shot('title', card), s);
      o.draw(shot('bloom', { kind: 'word', text: 'g e t' }, 2), { ...s, shotTime: 0.05 });
      o.draw(shot('mech', lyric, 3), s);
      expect(gradients).toHaveLength(0);
      expect(ops.some((x) => x.op === 'strokeText')).toBe(false);
      expect(ops.filter((x) => x.op === 'fillText').every((x) => !x.font.includes('S3RL'))).toBe(
        true,
      );
      expect(fillsOf(ops, 'Chariot:1').length).toBeGreaterThan(0);
      expect(fillsOf(ops, 'FASTER THAN THE CITY,')).toHaveLength(0);
    }
    expect(faces).toHaveLength(0);
  });
});
