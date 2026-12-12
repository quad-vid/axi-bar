// The S3RL side speakers (measured on the reference frames): two mirrored dark cabinets cropped by the frame
// edges, each with one woofer; the left one has a small LCD. Procedural canvas 2D, no bitmaps. GL-backend/host
// class (not core): the stage owns the canvas, feeds it the analysis and decides when it is visible.
//
// Geometry (measured on the 1080p Tridactyl frames, L14/L16): per side the front is 0.218 of the frame width, whole,
// with its outer side face beside it, 0.022 out to the frame edge, 0.24 in all (L18, L19), top 0.018 and bottom 0.98 of the height, the inner edge
// slanted in by 0.02 of the width at the top, all corners rounded. Each
// whole speaker (body, labels, LCD, woofer) is a 3D box turned toward the centre (L18, L21): drawn flat, then
// warped by a perspective (`project`) whose horizontals rise toward the inner edge, more the lower they are (logo
// 1.9°, LCD 2.9°, measured), the inner side a little shorter; the outer side face shows as a lit band 0.022 wide. The woofer is centred 0.1 of the width in, at half the
// height: a dark cone, a chrome surround (outer radius 0.12 of the height, the cone hole 0.63 of it) lit from below,
// a dark rubber gap out to 1.36 and a bevel ring out to 1.59, brightest at the bottom. The LCD bezel sits at
// x 0.04–0.213, y 0.705–0.91, with a round knob at its lower left.
//
// Any frame (L20, L21): all of the above are fractions of a 16:9 reference box `SPEAKER_SCALE` (0.92) of the frame
// height (of 0.75 of the width on frames narrower than 4:3), centred on the height: the speakers are a little smaller
// than the frame and keep the reference's proportions on 16:10, ultra-wide or 4:3 screens.
//
// The pump (L14): only the woofer moves, in the reference a 0.4 s loop where the chrome and the cone scale by up to
// +12% while the woofer drifts by up to ≈0.15 of its radius; the cabinet, the gap and the labels never move.
//
// Cost: the static cabinet (bodies, the woofer recesses, embossed labels, LCD bezel, knob) is drawn once into an
// offscreen canvas and blitted with one drawImage per frame; only the woofers (three cached gradients, a handful of
// path ops per side), the LCD content and, during a drop warp, four self-copies are drawn per frame.
import { loadFonts } from './fonts';
import { S3RL_LETTERING } from '../content/s3rl';
import { hash, prng } from '../content/theme';

/** Embossed labels and the LCD logo use the collection's shipped faces, with the system sans as fallback. */
const LABEL_FONT = `"${S3RL_LETTERING.wide}", sans-serif`;
const LOGO_FONT = `"${S3RL_LETTERING.chrome}", "${S3RL_LETTERING.wide}", sans-serif`;

/** Visible share of a 16:9 frame's width per side (front plus side face) and the front's share. */
const VISIBLE_W = 0.24;
const CABINET_W = 0.218;
/**
 * The speakers are the 16:9 reference drawn at this share of the largest 16:9 box that fits the frame, centred on
 * the height, so they are a little smaller than the frame and keep their proportions on any aspect (L20).
 */
export const SPEAKER_SCALE = 0.92;

/** Largest woofer pump (chrome and cone scale), and its decay time (3 frames at 25 fps). */
export const PUMP_MAX = 0.12;
export const PUMP_S = 0.12;
/** The cone brightens a little on the pump (white overlay alpha at the peak). */
const BRIGHT_ALPHA = 0.06;
/** How far the woofer drifts on a full pump, in woofer radii. */
const DRIFT = 0.12;

const TAU = Math.PI * 2;
/**
 * The 3D view (L21): each front is a plane turned toward the centre about its woofer's vertical axis, so its
 * horizontals converge toward a vanishing point on the inner side. The eye level is `HORIZON` reference heights
 * above the reference box, the perspective `PERSP` per reference height: together they give the measured rise
 * toward the inner edge of the logo (0.033, 1.9°) and the LCD (0.05, 2.9°), steeper the lower an edge is.
 */
const HORIZON = -1.155;
const PERSP = 0.0255;
/** The outer side face's width, as a fraction of the frame width; the whole front sits beside it (L19). */
const SIDE_W = 0.022;

/** Woofer bands in chrome radii (L14): the cone hole and its offset, the rubber gap, the bevel ring. */
const HOLE_R = 0.632;
const HOLE_DX = -0.062;
const HOLE_DY = 0.024;
const GAP_R = 1.355;
const RING_R = 1.59;

/** Measured luma by angle (0 = right, clockwise, even steps): the chrome at mid radius, the gap, the bevel ring. */
const CHROME_LUMA = [
  91, 105, 129, 186, 225, 250, 255, 255, 234, 200, 171, 143, 123, 110, 110, 115, 128, 140, 149, 150,
  146, 136, 112, 89,
];
const GAP_LUMA = [36, 42, 52, 34, 30, 40, 56, 40];
const RING_LUMA = [67, 113, 157, 134, 87, 50, 35, 38];

export interface SpeakerGeometry {
  /** Visible width per side, px. */
  visible: number;
  /** Width of the front face per side, px; the outer side face fills the rest of `visible`. */
  cabinet: number;
  /** Top and bottom edges of the cabinets, px. */
  top: number;
  bottom: number;
  /** How far the inner edge is slanted in at the top, px. */
  slant: number;
  /** The left woofer (the right one is its mirror); `r` is the chrome surround's outer radius. */
  woofer: { cx: number; cy: number; r: number };
  /** The LCD bezel's outer box on the left cabinet. */
  lcd: { x0: number; y0: number; x1: number; y1: number };
  /** Height unit: the scaled 16:9 reference's height, px (y fractions and sizes multiply it). */
  u: number;
  /** Top of that reference box, px (it is centred on the frame height). */
  oy: number;
  /** Width unit: the scaled 16:9 reference's width, `u`·16/9 (x fractions multiply it). */
  k: number;
  /** The eye level of the 3D view, px (where the front's horizontals would stay flat). */
  horizon: number;
  /** Perspective of the turned front: its scale falls by this per px toward the inner side (see `project`). */
  persp: number;
  /** Width of the outer side face seen past the front, toward the frame edge, px. */
  side: number;
}

/**
 * Where a point (`x`, `y`) of the flat left front lands once the speaker is seen in 3D (the right speaker uses the
 * mirrored x). Columns keep their x (the measured widths already hold the foreshortening); each column is scaled
 * about the eye level by `1 / (1 + persp·(x − cx))`, so the woofer's axis stays put and the inner side, farther
 * away, is a little shorter and its horizontals rise toward it.
 */
export function project(g: SpeakerGeometry, x: number, y: number): { x: number; y: number } {
  const s = 1 / (1 + g.persp * (x - g.woofer.cx));
  return { x, y: g.horizon + (y - g.horizon) * s };
}

/**
 * The local linear part of `project` at (`x`, `y`) as canvas `transform` arguments: an element drawn flat about
 * that point and transformed by it turns and shrinks exactly like the cabinet around it.
 */
export function localAffine(
  g: SpeakerGeometry,
  x: number,
  y: number,
): [number, number, number, number, number, number] {
  const s = 1 / (1 + g.persp * (x - g.woofer.cx));
  return [1, -(y - g.horizon) * g.persp * s * s, 0, s, 0, 0];
}

/** Where everything goes for a frame of `width` × `height` px (see the file comment for the wide-frame rule). */
export function speakerGeometry(width: number, height: number): SpeakerGeometry {
  const u = SPEAKER_SCALE * Math.min(height, width * 0.75);
  const k = (u * 16) / 9;
  const oy = (height - u) / 2;
  const visible = VISIBLE_W * k;
  // Everything on the front is measured from its outer edge, which sits past the side face.
  const side = SIDE_W * k;
  const cx = 0.1 * k + side;
  return {
    visible,
    cabinet: CABINET_W * k,
    top: oy + 0.018 * u,
    bottom: oy + 0.98 * u,
    slant: 0.02 * k,
    woofer: { cx, cy: oy + 0.5 * u, r: Math.min(0.12 * u, cx, visible - cx) },
    lcd: { x0: 0.033 * k + side, y0: oy + 0.705 * u, x1: 0.206 * k + side, y1: oy + 0.91 * u },
    u,
    oy,
    k,
    horizon: oy + HORIZON * u,
    persp: PERSP / u,
    side,
  };
}

// --- woofer pump -------------------------------------------------------------------------------------------------

export interface PumpInput {
  kick: number;
  beat: boolean;
  /** Short-term loudness over the long-term average (1 = average). */
  energy: number;
  section: string;
}

/** How much a section lets the woofer move: still when calm (Yeah Science), full in a drive. */
function sectionGain(section: string): number {
  switch (section) {
    case 'drive':
      return 1;
    case 'build':
      return 0.6;
    case 'break':
    case 'calm':
      return 0.05;
    case 'silence':
      return 0;
    default:
      return 0.5;
  }
}

/**
 * The woofer's pump envelope, 0..1 (scale it by `PUMP_MAX`): jumps to its peak on a kick (a beat, or a rising kick
 * envelope) and falls linearly to rest in `PUMP_S` (≈3 frames at 25 fps), scaled by the section and its energy.
 */
export class WooferPump {
  private age = Infinity;
  private peak = 0;
  private prevKick = 0;

  step(dt: number, f: PumpInput): number {
    const rising = f.kick > 0.3 && f.kick - this.prevKick > 0.25;
    this.prevKick = f.kick;
    if (Number.isFinite(this.age)) this.age += Math.max(0, dt);
    if (f.beat || rising) {
      const strength = Math.min(1, Math.max(f.kick, f.beat ? 0.8 : 0));
      const amount = strength * sectionGain(f.section) * Math.min(1, Math.max(0, f.energy));
      if (amount >= this.current()) {
        this.peak = amount;
        this.age = 0;
      }
    }
    return this.current();
  }

  private current(): number {
    if (!Number.isFinite(this.age)) return 0;
    const v = this.peak * (1 - this.age / PUMP_S);
    return v < 1e-6 ? 0 : v;
  }
}

// --- LCD schedule ------------------------------------------------------------------------------------------------

export type LcdMode = 'live' | 'logo' | 'blank';
const MODES: readonly LcdMode[] = ['live', 'logo', 'blank'];

export interface LcdSegment {
  mode: LcdMode;
  /** Seconds, 2..6. */
  duration: number;
}

/** The segments of a seed in order; a mode never follows itself. */
function segments(seed: number, count: number): LcdSegment[] {
  const random = prng(hash(`lcd|${String(seed)}`));
  const out: LcdSegment[] = [];
  let prev: LcdMode | null = null;
  for (let i = 0; i < count; i++) {
    const duration = 2 + random() * 4;
    const options = MODES.filter((m) => m !== prev);
    const mode = options[Math.floor(random() * options.length) % options.length]!;
    out.push({ mode, duration });
    prev = mode;
  }
  return out;
}

/** The `index`-th LCD segment of a seed: 2–6 s, deterministic. */
export function lcdSegment(seed: number, index: number): LcdSegment {
  return segments(seed, index + 1)[index]!;
}

/** What the LCD shows at a time (s since its origin): deterministic per seed, any order of queries. */
export class LcdClock {
  private list: LcdSegment[] = [];
  private ends: number[] = [];

  constructor(private readonly seed: number) {}

  at(time: number): LcdSegment & { index: number; age: number } {
    const t = Math.max(0, time);
    while ((this.ends.at(-1) ?? 0) <= t) {
      this.list = segments(this.seed, this.list.length + 16);
      this.ends = [];
      let end = 0;
      for (const s of this.list) this.ends.push((end += s.duration));
    }
    let index = 0;
    while (this.ends[index]! <= t) index++;
    const seg = this.list[index]!;
    return { ...seg, index, age: t - (this.ends[index]! - seg.duration) };
  }
}

// --- drawing -----------------------------------------------------------------------------------------------------

export interface SpeakersFrame {
  kick: number;
  beat: boolean;
  beatPhase: number;
  energy: number;
  section: string;
  /** Render clock, s. */
  time: number;
  /** Drop warp envelope 0..1 (a brief radial zoom smear of the layer). */
  warp: number;
}

interface Pt {
  x: number;
  y: number;
}

/** Rounding of a polygon corner at `at` between `from` and `to` (a cubic close to a quarter ellipse). */
function corner(ctx: CanvasRenderingContext2D, from: Pt, at: Pt, to: Pt): void {
  const K = 0.5523;
  ctx.lineTo(from.x, from.y);
  ctx.bezierCurveTo(
    from.x + (at.x - from.x) * K,
    from.y + (at.y - from.y) * K,
    to.x + (at.x - to.x) * K,
    to.y + (at.y - to.y) * K,
    to.x,
    to.y,
  );
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function disc(ctx: CanvasRenderingContext2D, r: number, x = 0, y = 0): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function grey(luma: number, alpha = 1): string {
  const v = Math.round(Math.min(255, Math.max(0, luma)));
  return alpha >= 1 ? `rgb(${v},${v},${v})` : `rgba(${v},${v},${v},${alpha.toFixed(3)})`;
}

/** A conic gradient around (0, 0) through `lumas` at even angles from the right, clockwise, closed. */
function conic(ctx: CanvasRenderingContext2D, lumas: readonly number[]): CanvasGradient {
  const g = ctx.createConicGradient(0, 0, 0);
  lumas.forEach((v, i) => {
    g.addColorStop(i / lumas.length, grey(v));
  });
  g.addColorStop(1, grey(lumas[0]!));
  return g;
}

interface Gfx {
  chrome: CanvasGradient;
  lip: CanvasGradient;
  cone: CanvasGradient;
}

/** The LCD screen inside the bezel box (the thumbnail and the logo card are clipped to it). */
function lcdScreen(g: SpeakerGeometry): { x: number; y: number; w: number; h: number } {
  const h = g.u;
  const x = g.lcd.x0 + 0.008 * g.k;
  const y = g.lcd.y0 + 0.016 * h;
  return { x, y, w: g.lcd.x1 - 0.003 * g.k - x, h: g.lcd.y1 - 0.02 * h - y };
}

export class Speakers {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cache: HTMLCanvasElement;
  /** The cabinets drawn flat, before the 3D warp into `cache`. */
  private readonly flat: HTMLCanvasElement;
  private cacheDrawn = false;
  private gfx: Gfx | null = null;
  private width = 1;
  private height = 1;
  private geo = speakerGeometry(1, 1);
  private readonly pump = new WooferPump();
  private lcd = new LcdClock(0);
  private origin = 0;
  private lastTime = Number.NaN;
  /** The pump's previous value and the drift direction of the current kick (a new one per kick). */
  private lastAmount = 0;
  private kicks = 0;
  private driftAngle = 0;

  /** `source` is the background canvas the LCD thumbnails (draw right after it rendered: its buffer is not kept). */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly source: HTMLCanvasElement,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
    this.cache = canvas.ownerDocument.createElement('canvas');
    this.flat = canvas.ownerDocument.createElement('canvas');
    // The labels are cached: redraw them once the real faces arrive (the first frames use the fallback).
    loadFonts(S3RL_LETTERING.files, () => {
      this.cacheDrawn = false;
    });
  }

  /** Reseeds the LCD cycle (the track's seed) and starts it at `time` (render clock, s). */
  setSeed(seed: number, time: number): void {
    this.lcd = new LcdClock(seed);
    this.origin = time;
  }

  /** The canvas size in device pixels (the stage multiplies by devicePixelRatio, like the other layers). */
  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height && this.canvas.width === w) return;
    this.width = this.canvas.width = w;
    this.height = this.canvas.height = h;
    this.geo = speakerGeometry(w, h);
    this.cacheDrawn = false;
    this.gfx = null;
  }

  draw(f: SpeakersFrame): void {
    const { ctx, width: w, height: h } = this;
    const dt = Number.isNaN(this.lastTime)
      ? 0.04
      : Math.min(0.1, Math.max(0, f.time - this.lastTime));
    this.lastTime = f.time;
    const amount = this.pump.step(dt, f);
    if (amount > this.lastAmount + 1e-6) {
      this.driftAngle = prng(hash(`drift|${String(this.kicks++)}`))() * TAU;
    }
    this.lastAmount = amount;
    if (!this.cacheDrawn) this.drawCache();
    const gfx = (this.gfx ??= this.makeGfx());
    const g = this.geo;

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.cache, 0, 0);
    this.drawLcd(f.time);
    this.drawWoofer(gfx, g.woofer.cx, amount, false);
    this.drawWoofer(gfx, w - g.woofer.cx, amount, true);
    if (f.warp > 0.01) this.drawWarp(f.warp);
  }

  /** A zoom smear: translucent enlarged copies of the layer, from the frame centre (S3RL's drop warp). */
  private drawWarp(warp: number): void {
    const { ctx, canvas, width: w, height: h } = this;
    for (let k = 1; k <= 4; k++) {
      const f = 1 + k * 0.05 * warp;
      ctx.globalAlpha = (0.3 * warp) / k;
      ctx.drawImage(canvas, (w - w * f) / 2, (h - h * f) / 2, w * f, h * f);
    }
    ctx.globalAlpha = 1;
  }

  /** The moving woofer's gradients, in its own coordinates (centre at the origin, radius `r`). */
  private makeGfx(): Gfx {
    const { ctx } = this;
    const r = this.geo.woofer.r;
    const hole = HOLE_R * r;
    // The chrome surround: measured luma by angle, bright at the bottom where the light comes from.
    const chrome = conic(ctx, CHROME_LUMA);
    // Its lips: a dark rim where it meets the cone and a darker outer edge where it rolls into the gap.
    const lip = ctx.createRadialGradient(0, 0, hole, 0, 0, r);
    lip.addColorStop(0, 'rgba(0,0,0,0.45)');
    lip.addColorStop(0.06, 'rgba(0,0,0,0)');
    lip.addColorStop(0.82, 'rgba(0,0,0,0)');
    lip.addColorStop(1, 'rgba(0,0,0,0.38)');
    // The cone: dark and matte, a little lighter toward the bottom (luma ≈31–58).
    const cone = ctx.createLinearGradient(0, -hole, 0, hole);
    cone.addColorStop(0, grey(31));
    cone.addColorStop(0.6, grey(38));
    cone.addColorStop(1, grey(56));
    return { chrome, lip, cone };
  }

  /**
   * One woofer centred at (`cx`, cy), mirrored on the right: the chrome surround and the cone pump as one assembly
   * (scale up to +12%, drifting up to `DRIFT` radii); the gap and the bevel ring around it are cached and still.
   */
  private drawWoofer(gfx: Gfx, cx: number, amount: number, mirror: boolean): void {
    const { ctx } = this;
    const { cy, r } = this.geo.woofer;
    const s = 1 + PUMP_MAX * amount;
    const d = DRIFT * r * amount;
    ctx.save();
    ctx.translate(cx, cy);
    if (mirror) ctx.scale(-1, 1);
    // The local 3D turn at the woofer centre (its pivot, so it stays put); the right one is the left one mirrored.
    ctx.transform(...localAffine(this.geo, this.geo.woofer.cx, cy));
    if (d > 0) ctx.translate(Math.cos(this.driftAngle) * d, Math.sin(this.driftAngle) * d);
    ctx.scale(s, s);
    ctx.fillStyle = gfx.chrome;
    disc(ctx, r);
    ctx.fillStyle = gfx.lip;
    disc(ctx, r);
    ctx.translate(HOLE_DX * r, HOLE_DY * r);
    ctx.fillStyle = gfx.cone;
    disc(ctx, HOLE_R * r);
    if (amount > 0) {
      ctx.fillStyle = `rgba(255,255,255,${(BRIGHT_ALPHA * amount).toFixed(3)})`;
      disc(ctx, HOLE_R * r);
    }
    ctx.restore();
  }

  // --- LCD content (animated) ---

  private drawLcd(time: number): void {
    const { ctx } = this;
    const sc = lcdScreen(this.geo);
    const seg = this.lcd.at(time - this.origin);
    ctx.save();
    // The screen turns with the bezel around it (the local 3D turn at the bezel's centre).
    const { x0, y0, x1, y1 } = this.geo.lcd;
    this.view(ctx, (x0 + x1) / 2, (y0 + y1) / 2);
    roundedRect(ctx, sc.x, sc.y, sc.w, sc.h, 0.012 * this.geo.u);
    ctx.clip();
    ctx.fillStyle = '#020203';
    ctx.fillRect(sc.x, sc.y, sc.w, sc.h);
    const src = this.source;
    // The picture sits inside a thin black margin of the screen, like the reference.
    const m = 0.008 * this.geo.u;
    const x = sc.x + m;
    const y = sc.y + m;
    const w = sc.w - 2 * m;
    const h = sc.h - 2 * m;
    if (seg.mode === 'live' && src.width > 0 && src.height > 0) {
      // Cover: the largest centred crop of the background with the screen's aspect.
      const aspect = w / h;
      let cw = src.width;
      let ch = src.height;
      if (cw / ch > aspect) cw = ch * aspect;
      else ch = cw / aspect;
      ctx.drawImage(src, (src.width - cw) / 2, (src.height - ch) / 2, cw, ch, x, y, w, h);
    } else if (seg.mode === 'logo') {
      this.drawLogoCard(time, seg.age, x, y, w, h);
    }
    ctx.restore();
  }

  /** Maps what follows, drawn flat about (`x`, `y`) of the left front, into the 3D view around that point. */
  private view(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const p = project(this.geo, x, y);
    ctx.translate(p.x, p.y);
    ctx.transform(...localAffine(this.geo, x, y));
    ctx.translate(-x, -y);
  }

  /** The "S3RL" card: steady, with RGB-split and sliced glitch bursts (deterministic from the time). */
  private drawLogoCard(
    time: number,
    age: number,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const { ctx } = this;
    ctx.fillStyle = '#0b0b16';
    ctx.fillRect(x, y, w, h);
    const tick = Math.floor(time * 12);
    const random = prng(hash(`logo|${String(tick)}`));
    // Glitches burst at the start of the card and now and then.
    const glitch = age < 0.35 || random() < 0.18;
    const shake = glitch ? (random() - 0.5) * 0.12 * w : 0;
    ctx.font = `900 ${(0.3 * w).toFixed(1)}px ${LOGO_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = x + w / 2;
    const cy = y + h / 2;
    if (glitch) {
      ctx.fillStyle = 'rgba(0,255,255,0.8)';
      ctx.fillText('S3RL', cx - 0.03 * w + shake, cy);
      ctx.fillStyle = 'rgba(255,0,200,0.8)';
      ctx.fillText('S3RL', cx + 0.03 * w + shake, cy);
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillText('S3RL', cx + shake * 0.5, cy);
    if (glitch) {
      for (let i = 0; i < 3; i++) {
        const by = y + random() * h;
        ctx.fillStyle = i % 2 ? 'rgba(0,255,255,0.35)' : 'rgba(255,255,255,0.3)';
        ctx.fillRect(x + (random() - 0.5) * 0.2 * w, by, w, 0.02 * h + random() * 0.05 * h);
      }
    }
  }

  // --- static cabinet (cached) ---

  /**
   * Bodies, woofer recesses, LCD bezel and knob, and the embossed labels of both cabinets, drawn once per size: first
   * flat (the right cabinet is the left one mirrored, light included; its labels are not mirrored), then each
   * cabinet is warped into its 3D view column by column (`project`), so every element turns with it.
   */
  private drawCache(): void {
    const { width: w, height: h } = this;
    const g = this.geo;
    const k = g.k;
    const y = (f: number): number => g.oy + f * g.u;
    this.flat.width = this.cache.width = w;
    this.flat.height = this.cache.height = h;
    const flat = this.flat.getContext('2d');
    if (!flat) throw new Error('2D canvas is not available');
    flat.clearRect(0, 0, w, h);
    this.drawBody(flat, g);
    this.drawBezel(flat, g);
    this.label(flat, 'S3RL', 0.0094 * k + g.side, 0.193 * k + g.side, y(0.093), y(0.192));
    flat.save();
    flat.translate(w, 0);
    flat.scale(-1, 1);
    this.drawBody(flat, g);
    flat.restore();
    this.label(flat, 'EMFA', w - 0.176 * k - g.side, w - 0.0073 * k - g.side, y(0.09), y(0.183));
    this.label(flat, 'music', w - 0.178 * k - g.side, w - 0.0115 * k - g.side, y(0.189), y(0.229));
    const ctx = this.cache.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    ctx.clearRect(0, 0, w, h);
    // One-pixel columns, each scaled about the eye level (the outline's soft rim reaches a little past `visible`).
    const span = Math.min(Math.ceil(g.visible + 0.01 * g.u), Math.floor(w / 2));
    for (let x = 0; x < span; x++) {
      const top = project(g, x, 0).y;
      const tall = project(g, x, h).y - top;
      ctx.drawImage(this.flat, x, 0, 1, h, x, top, 1, tall);
      ctx.drawImage(this.flat, w - 1 - x, 0, 1, h, w - 1 - x, top, 1, tall);
    }
    this.cacheDrawn = true;
  }

  /**
   * An embossed label stretched to fill the box x0..x1 × top..baseline (the measured logo boxes): a raised face
   * framed by a dark groove and a lit outer rim, with a soft shadow below, like the cast logos of the reference.
   */
  private label(
    ctx: CanvasRenderingContext2D,
    text: string,
    x0: number,
    x1: number,
    top: number,
    baseline: number,
  ): void {
    const size = 100;
    ctx.font = `400 ${String(size)}px ${LABEL_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(text);
    const left = m.actualBoundingBoxLeft || 0;
    const width = m.actualBoundingBoxRight ? m.actualBoundingBoxRight + left : m.width;
    const ascent = m.actualBoundingBoxAscent || (text === text.toLowerCase() ? 0.56 : 0.72) * size;
    const descent = m.actualBoundingBoxDescent || 0;
    const sx = (x1 - x0) / Math.max(1, width);
    const sy = (baseline - top) / Math.max(1, ascent + descent);
    const px = (v: number): number => v / Math.sqrt(sx * sy);
    const tall = baseline - top;
    ctx.save();
    ctx.translate(x0, baseline - descent * sy);
    ctx.scale(sx, sy);
    ctx.lineJoin = 'round';
    const at = left;
    // Soft cast shadow, down and to the right.
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 0.06 * tall;
    ctx.shadowOffsetX = 0.02 * tall;
    ctx.shadowOffsetY = 0.04 * tall;
    ctx.lineWidth = px(0.15 * tall);
    const rim = ctx.createLinearGradient(0, -ascent, 0, descent);
    rim.addColorStop(0, grey(205));
    rim.addColorStop(0.55, grey(150));
    rim.addColorStop(1, grey(78));
    ctx.strokeStyle = rim;
    ctx.strokeText(text, at, 0);
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.lineWidth = px(0.075 * tall);
    ctx.strokeStyle = grey(40);
    ctx.strokeText(text, at, 0);
    const face = ctx.createLinearGradient(0, -ascent, 0, descent);
    face.addColorStop(0, grey(150));
    face.addColorStop(1, grey(122));
    ctx.fillStyle = face;
    ctx.fillText(text, at, 0);
    ctx.restore();
  }

  /** The left cabinet with its woofer recess, in its own coordinates (the inner edge is at `visible`). */
  private drawBody(ctx: CanvasRenderingContext2D, g: SpeakerGeometry): void {
    const { k, top, bottom, slant } = g;
    const h = g.u;
    const x0 = g.visible - g.cabinet;
    const xi = g.visible;
    const span = bottom - top;
    const inner = (y: number): number => xi - slant * (1 - (y - top) / span);
    // Measured corner sizes (L14): small at the top outer corner, rounder at the top inner one, and long flat
    // curves at the bottom where the cabinet's lower face turns away. `out` moves the outer edge outward by the side
    // face, giving the silhouette of the side of the box behind the front.
    const path = (out = 0): void => {
      const x0 = g.visible - g.cabinet - out;
      ctx.beginPath();
      ctx.moveTo(x0, top + 0.03 * h);
      corner(ctx, { x: x0, y: top + 0.03 * h }, { x: x0, y: top }, { x: x0 + 0.04 * k, y: top });
      const yTi = top + 0.07 * h;
      corner(
        ctx,
        { x: inner(top) - 0.05 * k, y: top },
        { x: inner(top), y: top },
        { x: inner(yTi), y: yTi },
      );
      const yBi = bottom - 0.05 * h;
      corner(ctx, { x: inner(yBi), y: yBi }, { x: xi, y: bottom }, { x: xi - 0.11 * k, y: bottom });
      corner(
        ctx,
        { x: x0 + 0.07 * k, y: bottom },
        { x: x0, y: bottom },
        { x: x0, y: bottom - 0.045 * h },
      );
      ctx.closePath();
    };
    // The outer side face, out to the frame edge: lighter than the front (measured), lit from the top.
    path(g.side);
    const sideFace = ctx.createLinearGradient(0, top, 0, bottom);
    sideFace.addColorStop(0, grey(160));
    sideFace.addColorStop(0.08, grey(118));
    sideFace.addColorStop(0.4, grey(82));
    sideFace.addColorStop(1, grey(54));
    ctx.fillStyle = sideFace;
    ctx.fill();
    // Body: neutral grey, lighter at the top (luma ≈100 at the labels, ≈78 above the woofer, ≈40 below).
    path();
    const body = ctx.createLinearGradient(0, top, 0, bottom);
    body.addColorStop(0, grey(112));
    body.addColorStop(0.06, grey(100));
    body.addColorStop(0.25, grey(78));
    body.addColorStop(0.5, grey(56));
    body.addColorStop(0.7, grey(42));
    body.addColorStop(1, grey(38));
    ctx.fillStyle = body;
    ctx.fill();
    ctx.save();
    ctx.clip();
    // The top face catches the light toward the inner corner.
    const glow = ctx.createRadialGradient(inner(top), top, 0, inner(top), top, 0.35 * h);
    glow.addColorStop(0, 'rgba(255,255,255,0.12)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x0, top, xi - x0, 0.35 * h);
    // A rounded rim all around, and the bright highlight along the top edge (luma ≈200).
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.008 * h;
    ctx.strokeStyle = 'rgba(190,190,190,0.35)';
    path();
    ctx.stroke();
    const band = ctx.createLinearGradient(0, top, 0, top + 0.022 * h);
    band.addColorStop(0, 'rgba(230,230,230,0.8)');
    band.addColorStop(0.3, 'rgba(200,200,200,0.35)');
    band.addColorStop(1, 'rgba(200,200,200,0)');
    ctx.fillStyle = band;
    ctx.fillRect(x0, top, xi - x0, 0.022 * h);
    ctx.restore();
    // The crease between the front and the outer side face: a lit edge, bright at the top and fading down.
    const crease = ctx.createLinearGradient(0, top, 0, bottom);
    crease.addColorStop(0, 'rgba(235,235,235,0.75)');
    crease.addColorStop(0.35, 'rgba(200,200,200,0.35)');
    crease.addColorStop(1, 'rgba(160,160,160,0.12)');
    ctx.strokeStyle = crease;
    ctx.lineWidth = 0.003 * h;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, top + 0.03 * h);
    ctx.lineTo(x0, bottom - 0.045 * h);
    ctx.stroke();
    // The woofer recess is cut into the front only, never into the side face.
    ctx.save();
    path();
    ctx.clip();
    this.drawRecess(ctx, g);
    ctx.restore();
  }

  /** The still part of the woofer: the bevel ring (lit lower right) and the dark rubber gap the surround pumps in. */
  private drawRecess(ctx: CanvasRenderingContext2D, g: SpeakerGeometry): void {
    const { cx, cy, r } = g.woofer;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = conic(ctx, RING_LUMA);
    disc(ctx, RING_R * r);
    // The ring rolls softly into the body outside and drops into the gap inside.
    const roll = ctx.createRadialGradient(0, 0, GAP_R * r, 0, 0, RING_R * r);
    roll.addColorStop(0, 'rgba(0,0,0,0.5)');
    roll.addColorStop(0.25, 'rgba(0,0,0,0)');
    roll.addColorStop(0.8, 'rgba(0,0,0,0)');
    roll.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = roll;
    disc(ctx, RING_R * r);
    ctx.fillStyle = conic(ctx, GAP_LUMA);
    disc(ctx, GAP_R * r);
    const deep = ctx.createRadialGradient(0, 0, r, 0, 0, GAP_R * r);
    deep.addColorStop(0, 'rgba(0,0,0,0.45)');
    deep.addColorStop(0.7, 'rgba(0,0,0,0)');
    deep.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = deep;
    disc(ctx, GAP_R * r);
    ctx.restore();
  }

  /** The LCD's grey tube frame with its nubs and tabs, and the round knob at its lower left (left cabinet only). */
  private drawBezel(ctx: CanvasRenderingContext2D, g: SpeakerGeometry): void {
    const h = g.u;
    const { k } = g;
    const { x0, y0, x1, y1 } = g.lcd;
    const sc = lcdScreen(g);
    const e = 0.005 * h;
    const tube = (): void => {
      roundedRect(ctx, sc.x - e, sc.y - e, sc.w + 2 * e, sc.h + 2 * e, 0.016 * h);
    };
    const metal = ctx.createLinearGradient(0, y0, 0, y1);
    metal.addColorStop(0, grey(168));
    metal.addColorStop(0.5, grey(140));
    metal.addColorStop(1, grey(112));
    const knobX = x0 + 0.019 * k;
    const knobY = y1 + 0.003 * h;
    // Recessed plate behind the frame, then the frame's shadow.
    ctx.fillStyle = grey(26);
    tube();
    ctx.fill();
    disc(ctx, 0.05 * h, knobX, knobY);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 0.016 * h;
    ctx.save();
    ctx.translate(0.002 * h, 0.004 * h);
    tube();
    ctx.stroke();
    ctx.restore();
    // Tabs on the top and the bottom edges.
    ctx.fillStyle = metal;
    roundedRect(ctx, x0 + 0.034 * k, y0 + 0.002 * h, 0.018 * k, 0.011 * h, 0.004 * h);
    ctx.fill();
    roundedRect(ctx, x0 + 0.109 * k, y1 - 0.007 * h, 0.05 * k, 0.012 * h, 0.005 * h);
    ctx.fill();
    // The tube itself, with a highlight on its upper side.
    ctx.strokeStyle = metal;
    ctx.lineWidth = 0.009 * h;
    tube();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(235,235,235,0.55)';
    ctx.lineWidth = 0.0025 * h;
    ctx.save();
    ctx.translate(0, -0.002 * h);
    tube();
    ctx.stroke();
    ctx.restore();
    // Nubs at three corners.
    for (const [nx, ny] of [
      [x0 + 0.017 * k, y0 + 0.02 * h],
      [x1 - 0.016 * k, y0 + 0.003 * h],
      [x1 - 0.01 * k, y1 - 0.02 * h],
    ] as const) {
      ctx.fillStyle = grey(30);
      disc(ctx, 0.009 * h, nx + 0.001 * h, ny + 0.002 * h);
      ctx.fillStyle = metal;
      disc(ctx, 0.008 * h, nx, ny);
    }
    // The knob: a housing ring in the frame's metal and a lit dome.
    ctx.fillStyle = grey(30);
    disc(ctx, 0.045 * h, knobX + 0.002 * h, knobY + 0.004 * h);
    ctx.fillStyle = metal;
    disc(ctx, 0.042 * h, knobX, knobY);
    ctx.fillStyle = grey(52);
    disc(ctx, 0.031 * h, knobX, knobY);
    const r = 0.027 * h;
    const dome = ctx.createRadialGradient(knobX - 0.4 * r, knobY - 0.45 * r, 0, knobX, knobY, r);
    dome.addColorStop(0, grey(205));
    dome.addColorStop(0.5, grey(140));
    dome.addColorStop(1, grey(70));
    ctx.fillStyle = dome;
    disc(ctx, r, knobX, knobY);
  }
}
