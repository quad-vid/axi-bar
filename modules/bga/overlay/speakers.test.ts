import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LcdClock,
  localAffine,
  project,
  lcdSegment,
  PUMP_MAX,
  PUMP_S,
  SPEAKER_SCALE,
  Speakers,
  speakerGeometry,
  WooferPump,
  type LcdMode,
} from './speakers';

afterEach(() => {
  vi.restoreAllMocks();
});

interface Call {
  name: string;
  args: unknown[];
}

const fontWaiters: (() => void)[] = [];
vi.mock('./fonts', () => ({
  loadFonts: (_files: unknown, onLoad: () => void) => {
    fontWaiters.push(onLoad);
  },
}));

/** A 2D context recording its calls (gradients are inert objects). One per canvas. */
function recorder() {
  const calls: Call[] = [];
  const props: Record<string, unknown> = {};
  const gradient = { addColorStop: () => undefined };
  const ctx = new Proxy(props, {
    get(target, prop) {
      if (prop === 'calls') return calls;
      if (typeof prop !== 'string') return undefined;
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (t: string) => ({ width: t.length * 10 });
      if (prop.startsWith('create')) return () => gradient;
      return (...args: unknown[]) => {
        calls.push({ name: prop, args });
      };
    },
    set(target, prop, value: unknown) {
      target[prop as string] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

function setup(width = 1920, height = 1080) {
  const contexts = new Map<HTMLCanvasElement, ReturnType<typeof recorder>>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    let r = contexts.get(this);
    if (!r) contexts.set(this, (r = recorder()));
    return r.ctx;
  });
  const canvas = document.createElement('canvas');
  const source = document.createElement('canvas');
  source.width = 640;
  source.height = 360;
  const s = new Speakers(canvas, source);
  s.resize(width, height);
  const main = contexts.get(canvas)!;
  return { s, canvas, source, main, contexts };
}

const base = {
  kick: 0,
  beat: false,
  beatPhase: 0,
  energy: 1,
  section: 'drive',
  time: 0,
  warp: 0,
};

describe('speakerGeometry', () => {
  // Measured on the 1080p Tridactyl frames (reference), then drawn a little smaller and
  // centred: the 16:9 reference scaled by SPEAKER_SCALE.
  it('places the cabinet and woofer at the measured fractions of a scaled 16:9 frame', () => {
    const g = speakerGeometry(1920, 1080);
    const u = SPEAKER_SCALE * 1080;
    // The reference's own proportions (L21: a non-uniform widening broke them).
    const k = (u * 16) / 9;
    const y = (f: number): number => (1080 - u) / 2 + f * u;
    expect(SPEAKER_SCALE).toBeCloseTo(0.92);
    expect(g.u).toBeCloseTo(u);
    expect(g.k).toBeCloseTo(k);
    // The whole front (0.218, as measured) plus the outer side face beside it, out to the frame edge (L18, L19).
    expect(g.visible).toBeCloseTo(0.24 * k);
    expect(g.cabinet).toBeCloseTo(0.218 * k);
    expect(g.visible - g.cabinet).toBeCloseTo(g.side);
    expect(g.top).toBeCloseTo(y(0.018));
    expect(g.bottom).toBeCloseTo(y(0.98));
    expect(g.woofer.cx).toBeCloseTo(0.122 * k);
    expect(g.woofer.cy).toBeCloseTo(540);
    // The chrome surround's outer radius (the recess ring reaches 1.59 of it).
    expect(g.woofer.r).toBeCloseTo(0.12 * u);
    // The LCD bezel's outer box (the screen sits inside it).
    expect(g.lcd.x0).toBeCloseTo(0.055 * k);
    expect(g.lcd.x1).toBeCloseTo(0.228 * k);
    expect(g.lcd.y0).toBeCloseTo(y(0.705));
    expect(g.lcd.y1).toBeCloseTo(y(0.91));
    expect(g.slant).toBeCloseTo(0.02 * k);
    // The 3D view (L21): the horizontals meet high above, so the logo's rise 0.033 (1.9°) and the LCD's 0.05
    // (2.9°) toward the inner edge, both measured, come from one perspective; the outer side face shows.
    expect(g.horizon).toBeCloseTo(y(-1.155));
    expect(g.persp).toBeCloseTo(0.0255 / u);
    expect(g.side).toBeCloseTo(0.022 * k);
  });

  it('is a little smaller than the frame, centred, never touching the top or the bottom', () => {
    const g = speakerGeometry(1920, 1080);
    expect(g.top).toBeGreaterThan(0.05 * 1080);
    expect(g.bottom).toBeLessThan(0.95 * 1080);
    expect(Math.abs(g.top + g.bottom - 1080)).toBeLessThan(5);
  });

  // L20: on a 16:10 screen (the user's 1536×960) the speaker got narrower and its woofer ring and labels broke.
  it('keeps the same proportions on any aspect, so nothing is cut or squashed', () => {
    const ref = speakerGeometry(1920, 1080);
    const shape = (g: ReturnType<typeof speakerGeometry>): number[] => [
      g.visible / g.u,
      g.cabinet / g.u,
      (g.bottom - g.top) / g.u,
      g.woofer.cx / g.u,
      g.woofer.r / g.u,
      (g.lcd.x1 - g.lcd.x0) / g.u,
      (g.lcd.y1 - g.lcd.y0) / g.u,
    ];
    for (const [w, h] of [
      [1536, 960],
      [5760, 1080],
      [1280, 1024],
    ] as const) {
      const g = speakerGeometry(w, h);
      shape(g).forEach((v, i) => expect(v).toBeCloseTo(shape(ref)[i]!, 6));
      // Sized by the height (a 16:10 screen keeps the full size); only a narrow frame (< 4:3) shrinks it.
      expect(g.u).toBeCloseTo(SPEAKER_SCALE * Math.min(h, w * 0.75));
      // The woofer's bevel ring stays inside the speaker.
      expect(g.woofer.cx + 1.59 * g.woofer.r).toBeLessThanOrEqual(g.visible);
      expect(g.top).toBeGreaterThan(0);
      expect(g.bottom).toBeLessThan(h);
    }
    expect(ref.cabinet / ref.visible).toBeCloseTo(0.218 / 0.24);
  });

  // L21: "imaginate que esto fuera figura 3D" — each cabinet is a box turned toward the centre, seen in perspective.
  it('projects the front like a 3D box turned toward the centre: the inner side is farther', () => {
    const g = speakerGeometry(1920, 1080);
    const { cx, cy } = g.woofer;
    // The woofer centre is the pivot.
    expect(project(g, cx, cy).x).toBeCloseTo(cx);
    expect(project(g, cx, cy).y).toBeCloseTo(cy);
    // Verticals stay vertical; the inner edge is shorter than the outer one (it is farther away).
    const outer = g.side;
    const inner = g.visible;
    const height = (x: number): number => project(g, x, g.bottom).y - project(g, x, g.top).y;
    expect(project(g, inner, g.top).x).toBeCloseTo(project(g, inner, g.bottom).x);
    expect(height(inner)).toBeLessThan(height(outer));
    expect(height(inner) / height(outer)).toBeGreaterThan(0.95);
    // Every horizontal converges toward the inner side: below the eye level it rises inward, the more so the lower
    // it is, so the bottom, the LCD, the woofer and the logo each get their own slope.
    const slope = (y: number): number =>
      (project(g, inner, y).y - project(g, outer, y).y) /
      (project(g, inner, y).x - project(g, outer, y).x);
    const lcdY = (g.lcd.y0 + g.lcd.y1) / 2;
    expect(slope(lcdY)).toBeCloseTo(-0.05, 2);
    expect(slope(g.bottom)).toBeLessThan(slope(lcdY));
    expect(slope(lcdY)).toBeLessThan(slope(cy));
    expect(slope(cy)).toBeLessThan(slope(0.15 * 1080));
    expect(slope(0.15 * 1080)).toBeLessThan(0);
  });

  it('gives each element the local turn of the projection at its own centre', () => {
    const g = speakerGeometry(1920, 1080);
    const x = (g.lcd.x0 + g.lcd.x1) / 2;
    const y = (g.lcd.y0 + g.lcd.y1) / 2;
    const [a, b, c, d] = localAffine(g, x, y);
    const e = 0.5;
    const p0 = project(g, x, y);
    const px = project(g, x + e, y);
    const py = project(g, x, y + e);
    expect(a).toBeCloseTo((px.x - p0.x) / e, 4);
    expect(b).toBeCloseTo((px.y - p0.y) / e, 4);
    expect(c).toBe(0);
    expect(d).toBeCloseTo((py.y - p0.y) / e, 4);
  });

  it('shrinks the woofer to fit a narrow frame', () => {
    const g = speakerGeometry(600, 1080);
    expect(g.woofer.cx - g.woofer.r).toBeGreaterThanOrEqual(-1e-9);
    expect(g.woofer.r).toBeLessThan(0.12 * 1080);
  });
});

describe('WooferPump', () => {
  const kickFrame = { kick: 1, beat: true, energy: 1, section: 'drive' };
  const rest = { kick: 0, beat: false, energy: 1, section: 'drive' };

  it('peaks on the kick frame at +12% and is back at rest in three frames at 25 fps', () => {
    const p = new WooferPump();
    expect(p.step(0.04, rest)).toBe(0);
    const peak = p.step(0.04, kickFrame);
    expect(1 + PUMP_MAX * peak).toBeCloseTo(1.12, 5);
    const a1 = p.step(0.04, { ...rest, kick: 0.8 });
    const a2 = p.step(0.04, { ...rest, kick: 0.6 });
    const a3 = p.step(0.04, { ...rest, kick: 0.4 });
    expect(a1).toBeLessThan(peak);
    expect(a2).toBeLessThan(a1);
    expect(a1).toBeGreaterThan(0);
    expect(a2).toBeGreaterThan(0);
    expect(a3).toBe(0);
    expect(PUMP_S).toBeCloseTo(0.12);
  });

  it('never goes past +12%, however loud', () => {
    const p = new WooferPump();
    p.step(0.04, rest);
    expect(p.step(0.04, { kick: 9, beat: true, energy: 9, section: 'drive' })).toBeLessThanOrEqual(
      1,
    );
  });

  it('is near still in calm passages and scales with section energy', () => {
    const amount = (section: string, energy: number): number => {
      const p = new WooferPump();
      p.step(0.04, { ...rest, section });
      return p.step(0.04, { ...kickFrame, section, energy });
    };
    expect(amount('calm', 1) * PUMP_MAX).toBeLessThan(0.01);
    expect(amount('silence', 1)).toBe(0);
    expect(amount('drive', 0.3)).toBeLessThan(amount('drive', 1));
    expect(amount('build', 1)).toBeLessThan(amount('drive', 1));
    expect(amount('drive', 1)).toBeGreaterThan(0.6);
  });

  it('pumps on a rising kick envelope without a beat flag, not on a steady one', () => {
    const p = new WooferPump();
    p.step(0.04, rest);
    expect(p.step(0.04, { ...rest, kick: 0.9 })).toBeGreaterThan(0);
    const q = new WooferPump();
    q.step(0.04, { ...rest, kick: 0.9 });
    for (let i = 0; i < 3; i++) q.step(0.04, { ...rest, kick: 0.9 });
    for (let i = 0; i < 6; i++) expect(q.step(0.04, { ...rest, kick: 0.9 })).toBe(0);
  });
});

describe('LCD schedule', () => {
  it('draws segments of 2–6 s, deterministic per seed', () => {
    for (let i = 0; i < 40; i++) {
      const a = lcdSegment(7, i);
      expect(a.duration).toBeGreaterThanOrEqual(2);
      expect(a.duration).toBeLessThanOrEqual(6);
      expect(lcdSegment(7, i)).toEqual(a);
    }
    const seq = (seed: number) => Array.from({ length: 12 }, (_, i) => lcdSegment(seed, i).mode);
    expect(seq(1)).toEqual(seq(1));
    expect(seq(1)).not.toEqual(seq(2));
  });

  it('cycles every mode and never repeats one back to back', () => {
    for (const seed of [1, 2, 3, 99, 4242]) {
      const modes = Array.from({ length: 30 }, (_, i) => lcdSegment(seed, i).mode);
      expect(new Set(modes)).toEqual(new Set<LcdMode>(['live', 'logo', 'blank']));
      for (let i = 1; i < modes.length; i++) expect(modes[i]).not.toBe(modes[i - 1]);
    }
  });

  it('a clock gives the same mode at the same time, forward or after a rewind', () => {
    const c = new LcdClock(5);
    const at = [0, 1, 3, 8, 15, 40, 100].map((t) => c.at(t).mode);
    const d = new LcdClock(5);
    expect([0, 1, 3, 8, 15, 40, 100].map((t) => d.at(t).mode)).toEqual(at);
    expect(c.at(0).mode).toBe(at[0]);
    expect(c.at(40).mode).toBe(at[5]);
    const seg = c.at(3);
    expect(seg.age).toBeGreaterThanOrEqual(0);
    expect(seg.age).toBeLessThan(seg.duration);
  });
});

describe('Speakers', () => {
  it('sizes its canvas and caches the cabinet in an offscreen canvas', () => {
    const { s, canvas, main, contexts } = setup(1280, 720);
    expect(canvas.width).toBe(1280);
    expect(canvas.height).toBe(720);
    s.draw({ ...base, time: 1 });
    // The static cabinet (both sides) is blitted from the cache: a canvas that is not the display one.
    const blit = main.calls.find((c) => c.name === 'drawImage' && c.args.length === 3);
    expect(blit).toBeDefined();
    const cache = blit!.args[0] as HTMLCanvasElement;
    expect(cache).not.toBe(canvas);
    expect(cache.width).toBe(1280);
    // Labels are drawn once per size into the flat sheet the cache is warped from, not every frame.
    const flat = [...contexts.keys()].find(
      (k) =>
        k !== canvas && k !== cache && contexts.get(k)!.calls.some((c) => c.name === 'fillText'),
    );
    const cacheTexts = contexts
      .get(flat!)!
      .calls.filter((c) => c.name === 'fillText')
      .map((c) => c.args[0]);
    expect(cacheTexts).toEqual(expect.arrayContaining(['S3RL', 'EMFA', 'music']));
  });

  it('sets the labels and the LCD logo in the shipped S3RL families', () => {
    const { s, canvas, main, contexts } = setup(1280, 720);
    s.draw({ ...base, time: 1 });
    const cache = [...contexts.keys()].find((k) => k !== canvas && k.width === 1280)!;
    const cacheFont = (contexts.get(cache)!.ctx as unknown as { font: string }).font;
    expect(cacheFont).toContain('"S3RL Wide"');
    // The LCD shows the logo card at some point within its first minute.
    for (let t = 1; t < 60; t += 0.25) s.draw({ ...base, time: t });
    const mainFont = (main.ctx as unknown as { font: string }).font;
    expect(mainFont).toContain('"S3RL Chrome"');
  });

  it('redraws the cached labels once the fonts arrive', () => {
    const { s, canvas, contexts } = setup();
    expect(fontWaiters.length).toBeGreaterThan(0);
    s.draw({ ...base, time: 1 });
    const cache = [...contexts.keys()].find((k) => k !== canvas)!;
    const texts = () => contexts.get(cache)!.calls.filter((c) => c.name === 'fillText').length;
    const before = texts();
    s.draw({ ...base, time: 1.04 });
    expect(texts()).toBe(before);
    for (const wake of fontWaiters) wake();
    s.draw({ ...base, time: 1.08 });
    expect(texts()).toBeGreaterThan(before);
  });

  it('rebuilds the cache only when the size changes', () => {
    const { s, canvas, contexts } = setup();
    s.draw({ ...base, time: 1 });
    const cache = [...contexts.keys()].find((k) => k !== canvas)!;
    const n = contexts.get(cache)!.calls.length;
    s.draw({ ...base, time: 1.04 });
    s.draw({ ...base, time: 1.08 });
    expect(contexts.get(cache)!.calls.length).toBe(n);
    s.resize(1000, 500);
    s.draw({ ...base, time: 2 });
    expect(contexts.get(cache)!.calls.length).toBeGreaterThan(n);
  });

  it('draws one woofer per side at the mirrored centres, scaled on the kick', () => {
    const { s, main } = setup();
    const scales = (): number[] =>
      main.calls
        .filter((c) => c.name === 'scale' && c.args[0] === c.args[1])
        .map((c) => c.args[0] as number);
    s.draw({ ...base, time: 1 });
    const restScales = scales();
    expect(restScales).toEqual([1, 1]);
    main.calls.length = 0;
    s.draw({ ...base, time: 1.04, kick: 1, beat: true });
    const pumped = scales();
    expect(pumped).toHaveLength(2);
    for (const v of pumped) expect(v).toBeCloseTo(1.12, 2);
    const g = speakerGeometry(1920, 1080);
    const centres = main.calls
      .filter((c) => c.name === 'translate')
      .map((c) => c.args[0] as number);
    expect(centres).toContain(g.woofer.cx);
    expect(centres.some((x) => Math.abs(x - (1920 - g.woofer.cx)) < 1e-6)).toBe(true);
  });

  it('does not move the cabinet: only the woofer group is transformed per frame', () => {
    const { s, main } = setup();
    s.draw({ ...base, time: 1 });
    main.calls.length = 0;
    s.draw({ ...base, time: 1.04, kick: 1, beat: true });
    const kicked = main.calls.filter((c) => c.name === 'rotate').map((c) => c.args[0]);
    main.calls.length = 0;
    s.draw({ ...base, time: 1.5 });
    const still = main.calls.filter((c) => c.name === 'rotate').map((c) => c.args[0]);
    // No roll at all, on a kick or at rest.
    expect(kicked).toEqual(still);
    const blit = main.calls.find((c) => c.name === 'drawImage' && c.args.length === 3);
    expect(blit!.args.slice(1)).toEqual([0, 0]);
  });

  it('draws each cabinet as one 3D view: the cache is the front warped column by column, no shear or roll', () => {
    const { s, canvas, main, contexts } = setup();
    s.draw({ ...base, time: 1 });
    const g = speakerGeometry(1920, 1080);
    const cache = [...contexts.keys()].find(
      (k) => k !== canvas && contexts.get(k)!.calls.some((c) => c.name === 'drawImage'),
    )!;
    const cacheCalls = contexts.get(cache)!.calls;
    expect(cacheCalls.some((c) => c.name === 'rotate' || c.name === 'transform')).toBe(false);
    // Full-height column strips: each lands where the projection puts it, with its own height.
    const strips = cacheCalls
      .filter((c) => c.name === 'drawImage' && c.args.length === 9)
      .map((c) => c.args.slice(1) as number[]);
    expect(strips.length).toBeGreaterThan(100);
    const at = (x: number): number[] => strips.find(([sx, , sw]) => sx! <= x && x < sx! + sw!)!;
    const outer = at(g.side + 2);
    const inner = at(g.visible - 2);
    // [sx, sy, sw, sh, dx, dy, dw, dh]
    expect(outer[4]).toBeCloseTo(project(g, outer[0]!, 0).x, 3);
    expect(outer[5]).toBeCloseTo(project(g, outer[0]!, 0).y, 3);
    expect(inner[7]! - (project(g, inner[0]!, 1080).y - project(g, inner[0]!, 0).y)).toBeCloseTo(
      0,
      3,
    );
    expect(inner[7]).toBeLessThan(outer[7]!);
    // The LCD screen and both woofers get the local turn at their own centres (the woofer is drawn mirrored on the
    // right, so it reuses the left one's): the LCD, lower, turns more.
    const turns = main.calls.filter((c) => c.name === 'transform').map((c) => c.args as number[]);
    expect(main.calls.some((c) => c.name === 'rotate')).toBe(false);
    const lcd = localAffine(g, (g.lcd.x0 + g.lcd.x1) / 2, (g.lcd.y0 + g.lcd.y1) / 2);
    const woofer = localAffine(g, g.woofer.cx, g.woofer.cy);
    expect(turns).toEqual([lcd, woofer, woofer]);
    expect(lcd[1]).toBeLessThan(woofer[1]);
  });

  it('shows the same LCD mode for the same seed and time', () => {
    const run = (): string[] => {
      const { s, main, source } = setup();
      s.setSeed(11, 0);
      const out: string[] = [];
      for (const t of [0.5, 3, 7, 12, 20, 33]) {
        main.calls.length = 0;
        s.draw({ ...base, time: t });
        const live = main.calls.some((c) => c.name === 'drawImage' && c.args[0] === source);
        const logo = main.calls.some((c) => c.name === 'fillText' && c.args[0] === 'S3RL');
        out.push(live ? 'live' : logo ? 'logo' : 'blank');
      }
      return out;
    };
    expect(run()).toEqual(run());
    expect(new Set(run()).size).toBeGreaterThan(1);
  });

  it('draws a downscaled thumbnail of the GL canvas in the LCD screen', () => {
    const { s, main, source } = setup();
    s.setSeed(3, 0);
    const g = speakerGeometry(1920, 1080);
    let found: unknown[] | undefined;
    for (let t = 0; t < 40 && !found; t += 0.5) {
      main.calls.length = 0;
      s.draw({ ...base, time: t });
      found = main.calls.find((c) => c.name === 'drawImage' && c.args[0] === source)?.args;
    }
    expect(found).toBeDefined();
    expect(found).toHaveLength(9);
    const [, sx, sy, sw, sh, dx, dy, dw, dh] = found as number[];
    // A centred crop of the source (cover) with the screen's aspect.
    expect(sx! + sw!).toBeLessThanOrEqual(640);
    expect(sy! + sh!).toBeLessThanOrEqual(360);
    expect(sw! / sh!).toBeCloseTo(dw! / dh!, 5);
    expect(sx! * 2 + sw!).toBeCloseTo(640);
    expect(dx).toBeGreaterThanOrEqual(g.lcd.x0);
    expect(dx! + dw!).toBeLessThanOrEqual(g.lcd.x1);
    expect(dy).toBeGreaterThanOrEqual(g.lcd.y0);
    expect(dy! + dh!).toBeLessThanOrEqual(g.lcd.y1);
  });

  it('smears the whole layer outward only while a warp is on', () => {
    const { s, main } = setup();
    s.draw({ ...base, time: 1 });
    const plain = main.calls.filter((c) => c.name === 'drawImage').length;
    main.calls.length = 0;
    s.draw({ ...base, time: 1.04, warp: 1 });
    const warped = main.calls.filter((c) => c.name === 'drawImage').length;
    expect(warped).toBeGreaterThan(plain + 3);
    main.calls.length = 0;
    s.draw({ ...base, time: 1.08, warp: 0 });
    expect(main.calls.filter((c) => c.name === 'drawImage').length).toBe(plain);
  });
});
