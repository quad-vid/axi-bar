// The 2D layer over the WebGL frame: title cards, subtitles, the break word, ghost text, the HUD line
// with its corner markers, the end card, and the speedometer of gauge shots. Sizes are fractions of
// the frame height measured on the 512×384 reference.
import type { Shot, TextCue } from '../engine/director';
import { fontReady, loadFonts } from './fonts';
import { FONTS, PALETTE, ULTRAMARINE_TEXT, css, type Rgb, type TextTheme } from '../content/theme';

export interface OverlayState {
  level: number;
  /** Trusted tempo for the gauge readout (0: none). */
  bpm?: number;
  kick: number;
  time: number;
  shotTime: number;
  flash: number;
}

const WHITE = 'rgba(255,255,255,0.96)';
/** High-key scenes: their text is set in dark ink. */
const BRIGHT: ReadonlySet<string> = new Set(['truss', 'rain', 'whiteout', 'chess']);
/** Typing speeds (characters per second) and letter delays (s) of the presets' text. */
const CARD_CPS = 16;
const VERSE_CPS = 42;
const SUBTITLE_CPS = 46;
const WORD_LETTER_S = 0.09;
const VERTICAL_LETTER_S = 0.12;
const CAPTION_CPS = 14;
/** How fast a stuttering caption repeats its last letter once written, and how many times at most. */
const STUTTER_CPS = 18;
const STUTTER_MAX = 24;
/** A shot's text is fully written by then; after it the layer is drawn once and left alone. */
const TYPING_S = 6;

/** How long a cue takes to write itself in at its natural speed (s). */
export function typingTime(cue: TextCue): number {
  switch (cue.kind) {
    case 'card':
      return (
        `${cue.word}:${cue.index}`.length / CARD_CPS +
        cue.lines.reduce((sum, line) => sum + line.length / VERSE_CPS + 0.08, 0)
      );
    case 'subtitle':
      return 0.15 + cue.lines.reduce((sum, line) => sum + line.length / SUBTITLE_CPS + 0.1, 0);
    case 'word':
      return [...cue.text].length * WORD_LETTER_S + 0.25;
    case 'hud':
      return 0.35;
    case 'ghost':
      return 0.5;
    case 'mini':
      return 0.2 + `${cue.word}:${cue.index}`.length / CARD_CPS;
    case 'vertical':
      return 0.3 + [...cue.text].length * VERTICAL_LETTER_S;
    case 'end':
      return cue.text.length / CARD_CPS + 0.5;
    case 'caption':
      return 0.1 + [...cue.text].length / CAPTION_CPS;
    case 'osd':
      return 0;
  }
}

/** The text of a caption at `t` on its typing clock: typed, then (stutter) its last letter repeated. */
export function captionText(cue: Extract<TextCue, { kind: 'caption' }>, t: number): string {
  const letters = [...cue.text];
  const n = Math.floor((t - 0.1) * CAPTION_CPS);
  if (n <= 0) return '';
  if (n <= letters.length || !cue.stutter) return letters.slice(0, n).join('');
  const done = 0.1 + letters.length / CAPTION_CPS;
  const extra = Math.min(STUTTER_MAX, Math.floor((t - done) * STUTTER_CPS));
  return cue.text + (letters.at(-1) ?? '').repeat(Math.max(0, extra));
}

/** "AM 3:14:07": a camcorder clock from seconds of the day. */
export function osdClock(seconds: number): string {
  const s = Math.floor(((seconds % 86400) + 86400) % 86400);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const pad = (v: number): string => String(v).padStart(2, '0');
  return `${h < 12 ? 'AM' : 'PM'} ${String(h % 12 || 12)}:${pad(m)}:${pad(s % 60)}`;
}

/** Shots shorter than this (s) show typed text whole: an animation there is only flicker. */
export const MIN_TYPING_SHOT_S = 0.4;

/**
 * The clock a typed cue runs on: the shot time, sped up so the cue finishes within the first half of a shot
 * that lasts `duration` seconds; Infinity (drawn whole) when the shot is too short to animate at all.
 */
export function typingClock(cue: TextCue, shotTime: number, duration: number): number {
  if (!(duration >= MIN_TYPING_SHOT_S)) return Infinity;
  const budget = duration * 0.5;
  return shotTime * Math.max(1, typingTime(cue) / budget);
}

/** `text` typed at `cps` characters per second, starting `delay` seconds into the shot. */
export function typed(text: string, t: number, cps: number, delay = 0): string {
  const n = Math.floor((t - delay) * cps);
  return n <= 0 ? '' : text.slice(0, n);
}
const PALE = 'rgba(206,212,255,0.86)';

/** S3RL lettering: how long a secondary word takes to fly in from the right (s), and the stagger between words. */
export const FLY_S = 0.3;
const FLY_STAGGER_S = 0.08;
/** Fraction of the frame width the flying words start away from their place. */
const FLY_DISTANCE = 0.35;
/** Lyric lines stay between the side speakers (0.22 of the width each): the central 0.56. */
const LYRIC_BAND = 0.56;

/** How far (px) the `index`-th flying word still is from its place `t` seconds into the shot: 0 once it is in. */
export function flyOffset(t: number, index: number, width: number): number {
  const u = Math.min(1, Math.max(0, (t - index * FLY_STAGGER_S) / FLY_S));
  return width * FLY_DISTANCE * (1 - u) ** 3;
}

/** The words of a flying-words cue. */
const flyWords = (text: string): string[] => text.split(/\s+/u).filter(Boolean);

/** Seconds a cue keeps moving under the lettering treatment (0: it is still). */
function lettersMotion(cue: TextCue): number {
  if (cue.kind === 'word')
    return FLY_S + Math.max(0, flyWords(cue.text).length - 1) * FLY_STAGGER_S;
  if (cue.kind === 'card') return FLY_S + FLY_STAGGER_S;
  return 0;
}

/** The chrome fill of the reference: sky blue, a bright horizon line a little above the middle, then violet. */
const CHROME_STOPS: readonly (readonly [number, string])[] = [
  [0, '#a8e4ff'],
  [0.28, '#bdf0ff'],
  [0.46, '#dff7ff'],
  [0.52, '#f4fbff'],
  [0.56, '#9f8cff'],
  [0.72, '#6a4cf0'],
  [1, '#3a1c9c'],
];

export class Overlay {
  private readonly ctx: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private drawnSerial = -1;
  /** The last draw had nothing left to animate. */
  private settled = false;
  /** A lettering font arrived: redraw the settled shot in it. */
  private readonly onFont = (): void => {
    this.drawnSerial = -1;
  };

  /** Pixel lettering, rendered small, thresholded and cached per text and size (see `pixelText`). */
  private readonly glyphs = new Map<string, HTMLCanvasElement | null>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private theme: TextTheme = ULTRAMARINE_TEXT,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
  }

  /** The colours of the title and end cards (a collection's); redrawn from the next frame. */
  setTheme(theme: TextTheme): void {
    this.theme = theme;
    this.drawnSerial = -1;
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.width = this.canvas.width = Math.max(1, Math.floor(width));
    this.height = this.canvas.height = Math.max(1, Math.floor(height));
    this.drawnSerial = -1;
  }

  draw(shot: Shot, s: OverlayState): void {
    // The text fades out into the white and back in with it.
    this.canvas.style.opacity = String(
      Math.round((1 - Math.min(1, Math.max(0, s.flash))) * 100) / 100,
    );
    const cues = shot.text ? [shot.text, ...shot.extras] : [...shot.extras];
    const lettering = this.theme.lettering;
    // The collection's fonts load in the background; until they are in, the system faces are drawn.
    if (lettering) loadFonts(lettering.files, this.onFont);
    // Typed text writes itself in over the first seconds; the gauge needle moves all along.
    // The camcorder clock runs all along; a stuttering caption keeps adding letters after it is typed.
    const animated =
      shot.scene === 'gauge' ||
      cues.some((cue) => cue.kind === 'osd' || (cue.kind === 'caption' && cue.stutter === true)) ||
      (cues.some((cue) => cue.typed === true) && s.shotTime < TYPING_S) ||
      (lettering !== undefined && cues.some((cue) => s.shotTime < lettersMotion(cue)));
    if (!animated && shot.serial === this.drawnSerial && this.settled) return;
    this.settled = !animated;
    this.drawnSerial = shot.serial;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    if (shot.scene === 'gauge') this.gauge(shot, s);
    for (const cue of cues) this.text(cue, shot, s);
  }

  private font(px: number, weight = 400, family: string = FONTS.card): string {
    return `${String(weight)} ${String(Math.round(px))}px ${family}`;
  }

  /** A lettering face (S3RL's `chrome` / `wide`) once loaded, else the system card face. */
  private face(which: 'chrome' | 'wide', px: number): string {
    const l = this.theme.lettering;
    const weight = which === 'chrome' ? 900 : 400;
    if (!l) return this.font(px);
    const family = which === 'chrome' ? l.chrome : l.wide;
    return fontReady(family)
      ? this.font(px, weight, `"${family}", ${FONTS.card}`)
      : this.font(px, which === 'chrome' ? 800 : 400);
  }

  /** Chrome title lettering centred at `cx`: navy outline under the gradient fill, a thin highlight and a flare. */
  private chrome(text: string, cx: number, y: number, size: number): void {
    const ctx = this.ctx;
    const letters = text.toUpperCase();
    let px = size;
    ctx.font = this.face('chrome', px);
    ctx.textAlign = 'center';
    const width = ctx.measureText(letters).width;
    const max = this.width * 0.8;
    if (width > max) {
      px = Math.max(8, Math.floor((px * max) / width));
      ctx.font = this.face('chrome', px);
    }
    ctx.lineJoin = 'round';
    // The outline first, with the drop shadow.
    ctx.strokeStyle = '#120a3a';
    ctx.lineWidth = px * 0.06;
    ctx.shadowColor = 'rgba(8,4,40,0.6)';
    ctx.shadowBlur = px * 0.1;
    ctx.shadowOffsetY = px * 0.04;
    ctx.strokeText(letters, cx, y);
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const fill = ctx.createLinearGradient(0, y - px * 0.72, 0, y);
    for (const [at, color] of CHROME_STOPS) fill.addColorStop(at, color);
    ctx.fillStyle = fill;
    ctx.fillText(letters, cx, y);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = Math.max(1, px * 0.012);
    ctx.strokeText(letters, cx, y);
    // The specular flare sits on one letter.
    const at = Math.min(2, letters.length - 1);
    const left = cx - ctx.measureText(letters).width / 2;
    const fx =
      left +
      ctx.measureText(letters.slice(0, at)).width +
      ctx.measureText(letters[at] ?? '').width * 0.5;
    const fy = y - px * 0.66;
    const r = px * 0.4;
    const flare = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
    flare.addColorStop(0, 'rgba(255,255,255,0.95)');
    flare.addColorStop(0.25, 'rgba(200,235,255,0.5)');
    flare.addColorStop(1, 'rgba(160,210,255,0)');
    ctx.fillStyle = flare;
    ctx.fillRect(fx - r, fy - r, r * 2, r * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(fx - r * 1.25, fy - px * 0.007, r * 2.5, px * 0.014);
    ctx.fillRect(fx - px * 0.007, fy - r * 1.25, px * 0.014, r * 2.5);
  }

  /**
   * A secondary word: lowercase, lilac grey with a blue glow, flying in from the right behind a trail of fading
   * copies. `index` staggers stacked words; `x` is where it comes to rest.
   */
  private flying(word: string, x: number, y: number, px: number, index: number, t: number): void {
    const ctx = this.ctx;
    const text = word.toLowerCase();
    const off = flyOffset(t, index, this.width);
    const u = Math.min(1, Math.max(0, (t - index * FLY_STAGGER_S) / FLY_S));
    ctx.font = this.face('wide', px);
    ctx.fillStyle = '#c8c0dc';
    ctx.shadowBlur = 0;
    if (off > 0.5) {
      for (let j = 4; j >= 1; j--) {
        ctx.globalAlpha = (0.5 * u + 0.15) / j;
        ctx.fillText(text, x + off + off * 0.1 * j, y);
      }
    }
    ctx.globalAlpha = Math.min(1, 0.35 + u * 2);
    ctx.shadowColor = '#3a8cff';
    ctx.shadowBlur = px * 0.35;
    ctx.fillText(text, x + off, y);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  /** Lyric lines: wide white caps with a crimson outline, centred between the speakers, at most two lines. */
  private lyric(lines: readonly string[], size: number): void {
    const ctx = this.ctx;
    const H = this.height;
    const W = this.width;
    const shown = lines.slice(0, 2).map((l) => l.toUpperCase());
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = H / 240;
    shown.forEach((text, i) => {
      ctx.font = this.face('wide', size);
      const width = ctx.measureText(text).width;
      const px = Math.max(8, Math.floor(size * Math.min(1, (W * LYRIC_BAND) / (width || 1))));
      ctx.font = this.face('wide', px);
      const y = H * 0.9 - (shown.length - 1 - i) * px * 1.35;
      ctx.strokeStyle = '#a0122a';
      ctx.strokeText(text, W / 2, y);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, W / 2, y);
    });
  }

  private text(cue: TextCue, shot: Shot, s: OverlayState): void {
    const ctx = this.ctx;
    const H = this.height;
    const W = this.width;
    // Untyped text is drawn as it ends up: whole, from the first frame of the shot. Typed text always
    // finishes within the first half of its shot: faster when the shot is short, whole when it is too short.
    const t = cue.typed === true ? typingClock(cue, s.shotTime, shot.duration) : Infinity;
    const ink = BRIGHT.has(shot.scene);
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    const lettering = this.theme.lettering?.treatment === 'chrome';
    switch (cue.kind) {
      case 'card': {
        if (lettering) {
          this.chrome(cue.word, W / 2, H * 0.42, H * 0.13);
          ctx.textAlign = 'center';
          cue.lines.slice(0, 2).forEach((line, i) => {
            this.flying(line, W / 2, H * 0.52 + i * H * 0.06, H * 0.045, i, s.shotTime);
          });
          break;
        }
        ctx.shadowColor = css(this.theme.shadow, 0.55);
        ctx.shadowBlur = H * 0.01;
        ctx.fillStyle = WHITE;
        const small = H * 0.034;
        const big = H * 0.108;
        // The big "Word:N" types first, then the verse line by line.
        const head = `${cue.word}:${cue.index}`;
        const headDone = head.length / CARD_CPS;
        const line = (i: number, text: string): string =>
          typed(text, t, VERSE_CPS, headDone + i * (text.length / VERSE_CPS + 0.08));
        if (cue.align === 'right') {
          ctx.textAlign = 'left';
          const x = W - H * 0.03;
          ctx.font = this.font(big);
          ctx.fillText(typed(head, t, CARD_CPS), x - ctx.measureText(head).width, H * 0.965);
          ctx.font = this.font(small);
          cue.lines.forEach((text, i) => {
            const shown = line(i, text);
            ctx.fillText(
              shown,
              x - ctx.measureText(text).width,
              H * 0.775 - (cue.lines.length - 1 - i) * small * 1.18,
            );
          });
        } else {
          ctx.textAlign = 'left';
          const x = H * 0.015;
          ctx.font = this.font(big * 0.62);
          ctx.fillText(typed(head, t, CARD_CPS), x, H * 0.475);
          ctx.font = this.font(small * 0.9);
          cue.lines.forEach((text, i) => {
            ctx.fillText(line(i, text), x, H * 0.52 + i * small * 1.08);
          });
        }
        break;
      }
      case 'subtitle': {
        if (lettering) {
          this.lyric(cue.lines, H * 0.04);
          break;
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = ink ? 'rgba(24,28,84,0.86)' : PALE;
        const px = H * 0.024;
        ctx.font = this.font(px);
        ctx.letterSpacing = `${String(Math.round(px * 0.08))}px`;
        // Line after line, each typed out, a small block at the head while it writes.
        let delay = 0.15;
        cue.lines.forEach((text, i) => {
          const shown = typed(text, t, SUBTITLE_CPS, delay);
          const y = H * 0.985 - (cue.lines.length - 1 - i) * px * 1.22;
          ctx.fillText(shown, H * 0.022, y);
          if (shown.length > 0 && shown.length < text.length) {
            const x = H * 0.022 + ctx.measureText(shown).width;
            ctx.fillRect(x + px * 0.1, y - px * 0.75, px * 0.45, px * 0.85);
          }
          delay += text.length / SUBTITLE_CPS + 0.1;
        });
        break;
      }
      case 'word': {
        if (lettering) {
          ctx.textAlign = 'left';
          const px = H * 0.075;
          flyWords(cue.text).forEach((word, i) => {
            this.flying(word, W * 0.24 + i * W * 0.05, H * 0.5 + i * px * 1.3, px, i, s.shotTime);
          });
          break;
        }
        ctx.textAlign = 'left';
        // Gray-blue on the white break card, faint white over dark shots.
        ctx.fillStyle = ink ? 'rgba(126,134,196,0.9)' : 'rgba(214,220,255,0.6)';
        const px = H * 0.036;
        ctx.font = this.font(px, 300);
        ctx.letterSpacing = `${String(Math.round(px * 0.55))}px`;
        // Letter by letter, each fading in.
        const y = ink ? H * 0.51 : H * 0.88;
        let x = W * 0.125;
        [...cue.text].forEach((ch, i) => {
          ctx.globalAlpha = Math.max(0, Math.min(1, (t - i * WORD_LETTER_S) / 0.25));
          if (ctx.globalAlpha > 0) ctx.fillText(ch, x, y);
          x += ctx.measureText(ch).width;
        });
        break;
      }
      case 'ghost': {
        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(176,178,214,0.42)';
        const px = H * 0.125;
        ctx.font = this.font(px);
        // Fades in and drifts left, slowly, like footage behind it.
        ctx.globalAlpha = Math.min(1, t / 0.5);
        ctx.fillText(
          cue.text,
          W * 0.41 +
            (shot.variant - 1.5) * H * 0.02 -
            (cue.typed === true ? s.shotTime : 0) * H * 0.025,
          H * 0.79,
        );
        // Scanlines cut through the ghost text.
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        const step = Math.max(3, Math.round(H / 180));
        for (let y = 0; y < H; y += step) ctx.fillRect(0, y, W, Math.ceil(step / 2));
        break;
      }
      case 'hud': {
        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(214,220,236,0.88)';
        const px = H * 0.022;
        ctx.font = this.font(px, 600, FONTS.hud);
        ctx.letterSpacing = `${String(Math.round(px * 0.12))}px`;
        const y = shot.variant % 2 === 0 ? H * 0.29 : H * 0.79;
        // A brief type-on, then a steady line.
        const shown = Math.floor(Math.min(1, t / 0.35) * cue.text.length);
        ctx.fillText(cue.text.slice(0, shown), W * 0.02, y);
        this.corner(W - H * 0.07, H * 0.025, H * 0.045);
        this.corner(H * 0.025, H - H * 0.07, H * 0.045);
        break;
      }
      case 'mini': {
        // A small "Word:N" over the footage, bottom right, typed.
        ctx.shadowColor = ink ? 'rgba(255,255,255,0.6)' : css(this.theme.shadow, 0.55);
        ctx.shadowBlur = H * 0.008;
        ctx.fillStyle = ink ? 'rgba(20,22,70,0.9)' : WHITE;
        const px = H * 0.052;
        ctx.font = this.font(px);
        const text = `${cue.word}:${cue.index}`;
        const x = W - H * 0.03 - ctx.measureText(text).width;
        ctx.fillText(typed(text, t, CARD_CPS, 0.2), x, H * 0.955);
        break;
      }
      case 'vertical': {
        // Painted on the tower: one letter under the other, appearing from the top, with a thin rule.
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(20,22,70,0.82)';
        const px = H * 0.05;
        ctx.font = this.font(px, 300);
        const x = W * 0.8;
        const letters = [...cue.text];
        letters.forEach((ch, i) => {
          ctx.globalAlpha = Math.max(0, Math.min(1, (t - 0.1 - i * VERTICAL_LETTER_S) / 0.2));
          if (ctx.globalAlpha > 0) ctx.fillText(ch, x, H * 0.16 + i * px * 1.25);
        });
        ctx.globalAlpha = Math.min(1, t / 0.6) * 0.6;
        ctx.fillRect(x + px * 0.6, H * 0.12, Math.max(1, H * 0.002), letters.length * px * 1.25);
        break;
      }
      case 'end': {
        ctx.textAlign = 'left';
        const parts = cue.text.split(/\s{2}to\s{2}/u);
        const px = H * 0.04;
        let x = W * 0.66;
        const y = H * 0.535;
        const first = parts[0] ?? cue.text;
        ctx.font = this.font(px);
        ctx.fillStyle = css(this.theme.end);
        ctx.fillText(typed(first, t, CARD_CPS), x, y);
        x += ctx.measureText(first).width + px * 0.6;
        if (parts[1]) {
          const after = first.length / CARD_CPS + 0.2;
          ctx.font = this.font(px * 0.6);
          ctx.fillStyle = css(this.theme.endSoft, 0.9);
          ctx.fillText(typed('to', t, CARD_CPS, after), x, y);
          x += ctx.measureText('to').width + px * 0.6;
          ctx.font = this.font(px * 0.72);
          ctx.fillText(typed(parts[1], t, CARD_CPS, after + 0.3), x, y);
        }
        break;
      }
      case 'caption': {
        if (lettering) {
          const shown = cue.typed === true || cue.stutter === true ? captionText(cue, t) : cue.text;
          if (shown) this.lyric([shown], cue.size === 'big' ? H * 0.06 : H * 0.04);
          break;
        }
        // Centred pixel lettering, white with a hard drop shadow: small at the foot, big across the frame.
        const shown = cue.typed === true || cue.stutter === true ? captionText(cue, t) : cue.text;
        const big = cue.size === 'big';
        const px = big ? H * 0.1 : H * 0.034;
        // A pixel is about 1/9 of the letter height, as on the reference's bitmap lyrics.
        const cell = Math.max(1, Math.round(px / 9));
        const width = this.pixelWidth(cue.text, px, cell);
        const x = big ? Math.max(H * 0.04, (W - width) / 2) : (W - width) / 2;
        const y = big ? H * 0.56 : H * 0.9;
        this.pixelText(shown, x, y, px, cell, [1, 1, 1]);
        break;
      }
      case 'osd': {
        // A camcorder display: mode top left (a blinking dot when recording), tape speed, date and clock bottom right.
        const px = H * 0.045;
        const cell = Math.max(1, Math.round(px / 8));
        const m = H * 0.06;
        const rec = cue.mode === 'REC';
        const head = rec ? 'REC' : 'PLAY';
        this.pixelText(head, m + px * 0.9, m + px, px, cell, [1, 1, 1]);
        ctx.fillStyle = rec ? css(PALETTE.accent) : 'rgba(255,255,255,0.95)';
        if (!rec) {
          const x = m + px * 0.9 + this.pixelWidth(head, px, cell) + px * 0.4;
          ctx.beginPath();
          ctx.moveTo(x, m + px * 0.15);
          ctx.lineTo(x + px * 0.75, m + px * 0.55);
          ctx.lineTo(x, m + px * 0.95);
          ctx.fill();
        } else if (Math.floor(s.shotTime * 2) % 2 === 0) {
          ctx.beginPath();
          ctx.arc(m + px * 0.35, m + px * 0.55, px * 0.32, 0, Math.PI * 2);
          ctx.fill();
        }
        this.pixelText('SP', m, H - m, px, cell, [1, 1, 1]);
        const clock = osdClock(cue.clock + s.shotTime);
        this.pixelText(
          cue.date,
          W - m - this.pixelWidth(cue.date, px, cell),
          H - m - px * 1.3,
          px,
          cell,
          [1, 1, 1],
        );
        this.pixelText(clock, W - m - this.pixelWidth(clock, px, cell), H - m, px, cell, [1, 1, 1]);
        break;
      }
    }
    ctx.restore();
  }

  /** Width of `text` in pixel lettering of height `px` (in device pixels). */
  private pixelWidth(text: string, px: number, cell: number): number {
    const g = this.glyph(text, px, cell);
    return g ? g.width * cell : (this.ctx.measureText(text).width * px) / 10;
  }

  /**
   * Draws `text` as pixel lettering with its baseline at `y`: rendered at 1/`cell` of its size, thresholded to
   * hard pixels and scaled up without smoothing, with a one-cell black shadow, like a camcorder's or a console's
   * bitmap font. Falls back to plain text when no offscreen canvas is available.
   */
  private pixelText(text: string, x: number, y: number, px: number, cell: number, rgb: Rgb): void {
    if (!text) return;
    const ctx = this.ctx;
    const g = this.glyph(text, px, cell);
    if (!g) {
      ctx.font = this.font(px, 700, FONTS.hud);
      ctx.fillStyle = 'rgba(0,0,0,0.85)';
      ctx.fillText(text, x + cell, y + cell);
      ctx.fillStyle = css(rgb, 0.96);
      ctx.fillText(text, x, y);
      return;
    }
    const top = y - g.height * cell * 0.8;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.85;
    ctx.filter = 'brightness(0)';
    ctx.drawImage(g, x + cell, top + cell, g.width * cell, g.height * cell);
    ctx.filter = 'none';
    ctx.globalAlpha = 0.96;
    ctx.drawImage(g, x, top, g.width * cell, g.height * cell);
    ctx.restore();
  }

  private glyph(text: string, px: number, cell: number): HTMLCanvasElement | null {
    const key = `${String(px)}|${String(cell)}|${text}`;
    if (this.glyphs.has(key)) return this.glyphs.get(key) ?? null;
    if (this.glyphs.size > 256) this.glyphs.clear();
    const doc = this.canvas.ownerDocument;
    const c = doc.createElement('canvas');
    const g = c.getContext('2d', { willReadFrequently: true });
    let out: HTMLCanvasElement | null = null;
    // A context that cannot read its pixels back draws plain text instead (see `pixelText`).
    if (g && typeof g.getImageData === 'function') {
      const size = Math.max(6, Math.round(px / cell));
      g.font = this.font(size, 700, FONTS.hud);
      const w = Math.max(1, Math.ceil(g.measureText(text).width) + 2);
      const h = Math.ceil(size * 1.25);
      c.width = w;
      c.height = h;
      g.font = this.font(size, 700, FONTS.hud);
      g.fillStyle = '#fff';
      g.textBaseline = 'alphabetic';
      g.fillText(text, 1, Math.round(size * 0.95));
      try {
        const img = g.getImageData(0, 0, w, h);
        for (let i = 3; i < img.data.length; i += 4) img.data[i] = img.data[i]! >= 96 ? 255 : 0;
        g.putImageData(img, 0, 0);
        out = c;
      } catch {
        out = null;
      }
    }
    this.glyphs.set(key, out);
    return out;
  }

  /** The reference's corner marker: a small square with a diagonal, half filled. */
  private corner(x: number, y: number, size: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = 'rgba(220,224,240,0.85)';
    ctx.fillStyle = 'rgba(220,224,240,0.85)';
    ctx.lineWidth = Math.max(1, size * 0.08);
    ctx.strokeRect(x, y, size, size);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + size, y + size);
    ctx.lineTo(x, y + size);
    ctx.closePath();
    ctx.globalAlpha = 0.35;
    ctx.fill();
    ctx.restore();
  }

  /** A tilted speedometer: long and short ticks, numbers, "VU", a needle on the level. */
  private gauge(shot: Shot, s: OverlayState): void {
    const ctx = this.ctx;
    const H = this.height;
    const W = this.width;
    const red = shot.variant >= 2;
    ctx.save();
    const cx = W * (red ? 0.62 : 0.78);
    const cy = H * (red ? 0.95 : 1.05);
    const radius = H * (red ? 0.62 : 0.85);
    // Fake perspective: squash vertically and shear, drift slowly.
    ctx.translate(cx, cy);
    ctx.transform(1, -0.12 - 0.04 * Math.sin(s.time * 0.3), 0.32, 0.7, 0, 0);
    ctx.rotate(-0.15 + 0.05 * Math.sin(s.shotTime * 0.8));
    const start = Math.PI * 1.05;
    const end = Math.PI * 1.95;
    const color = red ? css(PALETTE.accent, 0.95) : 'rgba(220,226,255,0.92)';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.shadowColor = red ? css(PALETTE.accent, 0.9) : 'rgba(140,150,255,0.9)';
    ctx.shadowBlur = H * 0.02 * (1 + s.kick);
    ctx.lineCap = 'butt';
    const ticks = 60;
    for (let i = 0; i <= ticks; i++) {
      const a = start + ((end - start) * i) / ticks;
      const long = i % 5 === 0;
      const r0 = radius * (long ? 0.86 : 0.91);
      ctx.lineWidth = H * (long ? 0.007 : 0.0035);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
      ctx.stroke();
      if (long && !red) {
        ctx.save();
        ctx.font = this.font(H * 0.045);
        ctx.textAlign = 'center';
        ctx.translate(Math.cos(a) * radius * 0.76, Math.sin(a) * radius * 0.76);
        ctx.fillText(String((i / 5) * 10), 0, 0);
        ctx.restore();
      }
    }
    if (!red) {
      ctx.lineWidth = H * 0.004;
      ctx.beginPath();
      ctx.arc(0, 0, radius * 1.02, start, end);
      ctx.stroke();
      ctx.font = this.font(H * 0.11, 700);
      ctx.textAlign = 'center';
      ctx.fillText('VU', radius * 0.42, -radius * 0.32);
      ctx.font = this.font(H * 0.03);
      // The dial reads the real tempo when there is one.
      const bpm = s.bpm ?? 0;
      ctx.fillText(
        bpm > 0 ? `${String(Math.round(bpm))} BPM` : 'Corporation',
        -radius * 0.42,
        -radius * 0.62,
      );
    } else {
      ctx.font = this.font(H * 0.08, 700);
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(240,240,255,0.9)';
      ctx.fillText('E3', -radius * 0.1, -radius * 0.45);
    }
    // Needle.
    const a = start + (end - start) * Math.min(1, 0.08 + s.level * 0.95);
    ctx.lineWidth = H * 0.006;
    ctx.strokeStyle = red ? 'rgba(255,255,255,0.95)' : css(PALETTE.accent, 0.95);
    ctx.shadowColor = css(PALETTE.accent, 1);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * radius * 0.98, Math.sin(a) * radius * 0.98);
    ctx.stroke();
    ctx.restore();
  }
}
