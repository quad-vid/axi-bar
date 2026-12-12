import { modulate, type AudioBinding } from './modulation';
// The engine's own post effects: bloom + anamorphic streak (render passes), grading (fused) and CRT /
// pixelation (fused, only while the look asks for it). The host adds its own (see host-effects.ts, next to it).
import type { Painter, Program, Target } from './gl';
import type { ShotFx } from '../engine/director';
import type { PassContext, PostEffect } from './post';
import { BLUR, BRIGHT } from '../shaders/shaders';

function blur(
  painter: Painter,
  program: Program,
  src: Target,
  dst: Target,
  dx: number,
  dy: number,
) {
  painter.use(program, dst);
  painter.set2(program, 'uRes', dst.width, dst.height);
  painter.set2(program, 'uDir', dx, dy);
  painter.tex(program, 'uSrc', 0, src.tex);
  painter.draw();
}

function bright(painter: Painter, program: Program, src: Target, dst: Target) {
  painter.use(program, dst);
  painter.set2(program, 'uRes', dst.width, dst.height);
  painter.tex(program, 'uSrc', 0, src.tex);
  painter.draw();
}

/** Bright pass, then a tight blur (bloom) and a wide horizontal one (streak): six passes. */
function bloomPass(ctx: PassContext): Record<string, Target> {
  const { painter, pool, image } = ctx;
  const brightP = ctx.program(BRIGHT);
  const blurP = ctx.program(BLUR);
  const [bw, bh] = ctx.size(ctx.resolution);
  const bloomA = pool.acquire(bw, bh);
  const bloomB = pool.acquire(bw, bh);
  bright(painter, brightP, image, bloomA);
  blur(painter, blurP, bloomA, bloomB, 1.5, 0);
  blur(painter, blurP, bloomB, bloomA, 0, 1.5);
  pool.release(bloomB);
  const sh = Math.max(4, Math.round(bh / 2));
  const streakA = pool.acquire(bw, sh);
  const streakB = pool.acquire(bw, sh);
  bright(painter, brightP, image, streakA);
  blur(painter, blurP, streakA, streakB, 3, 0);
  blur(painter, blurP, streakB, streakA, 9, 0);
  pool.release(streakB);
  return { uBloom: bloomA, uStreak: streakA };
}

const BLOOM_BINDINGS: readonly AudioBinding[] = [{ source: 'kick', amount: 0.15 }];

export function bloomEffect(): PostEffect {
  return {
    id: 'bloom',
    hooks: {
      decl: `uniform sampler2D uBloom;
uniform sampler2D uStreak;
uniform float uBloomGain;`,
      sample: `vec4 bloom = texture(uBloom, uv);
  vec4 streak = texture(uStreak, uv);
  glow = (bloom.r * .9 + streak.r * .6) * uBloomGain;
  accent = c0.g + bloom.g * 1.2 + streak.g * .5;`,
    },
    params: [],
    resolution: 'quarter',
    enabled: true,
    pass: bloomPass,
    bind: ({ painter, program, frame }) => {
      painter.set1(program, 'uBloomGain', modulate(1, BLOOM_BINDINGS, frame, 1, 1.15));
    },
  };
}

/** Maps the scene's luminance/accent/cyan to the frame's palette (the collection's; ultramarine by default). */
export function gradingEffect(): PostEffect {
  return {
    id: 'grading',
    hooks: {
      decl: `uniform float uTint;
uniform vec3 cNight;
uniform vec3 cDeep;
uniform vec3 cUltra;
uniform vec3 cPeri;
uniform vec3 cCyan;
uniform vec3 cAccent;
uniform vec3 cTeal;
uniform vec3 cTealLight;
uniform vec3 cPaper;
vec3 ramp(float l, float tint) {
  // tint: 0 ultramarine, 1 cyan, 2 white high-key, 3 teal (the roles of the palette, see Palette).
  vec3 mid = tint > .5 && tint < 1.5 ? cCyan : tint > 2.5 ? cTeal : cUltra;
  vec3 low = tint > 2.5 ? cNight : cDeep;
  vec3 hi = tint > 2.5 ? mix(cTeal, cTealLight, .5) : cPeri;
  vec3 c = mix(cNight, low, smoothstep(0., .18, l));
  c = mix(c, mid, smoothstep(.12, .5, l));
  c = mix(c, hi, smoothstep(.45, .88, l));
  c = mix(c, vec3(1.), smoothstep(.82, 1.25, l));
  if (tint > 1.5 && tint < 2.5) c = mix(c, cPaper, .55);
  return c;
}`,
      grade: `float tint = uTint;
  col = ramp(l, tint);
  // The same light goes into every channel; only the scene itself is split by the chromatic offset.
  col.r = mix(col.r, ramp(lr + glow + extra, tint).r, .6);
  col.b = mix(col.b, ramp(lb + glow + extra, tint).b, .6);
  col = mix(col, ramp(l, 1.), clamp(cyan, 0., 1.) * (tint < .5 ? 1. : 0.));
  col += cAccent * accent;`,
    },
    params: [],
    resolution: 'full',
    enabled: true,
    bind({ painter, program, frame }) {
      const gl = painter.gl;
      painter.set1(program, 'uTint', frame.look.tint);
      const palette = frame.palette;
      for (const [name, rgb] of [
        ['cNight', palette.night],
        ['cDeep', palette.deep],
        ['cUltra', palette.ultramarine],
        ['cPeri', palette.periwinkle],
        ['cCyan', palette.cyan],
        ['cAccent', palette.accent],
        ['cTeal', palette.teal],
        ['cTealLight', palette.tealLight],
        ['cPaper', palette.paper],
      ] as const) {
        const loc = program.uniforms.get(name);
        if (loc) gl.uniform3f(loc, rgb[0], rgb[1], rgb[2]);
      }
    },
  };
}

/** Scanlines with a 60 Hz flicker, and a mosaic: both exist in the composite only for looks that use them. */
export function crtEffect(): PostEffect {
  return {
    id: 'crt',
    hooks: {
      decl: `uniform float uCrt;
uniform float uPixel;`,
      pixel: 'if (uPixel > 1.) frag = (floor(frag / uPixel) + .5) * uPixel;',
      post: `if (uCrt > .5) {
    float line = .55 + .45 * step(.5, fract(gl_FragCoord.y / 3.));
    col *= line;
    col *= .9 + .1 * sin(uTime * 60.);
  }`,
    },
    params: [],
    resolution: 'full',
    enabled: true,
    active: (frame) => frame.look.crt || frame.look.pixel > 0,
    bind({ painter, program, frame }) {
      const { look, width } = frame;
      painter.set1(program, 'uCrt', look.crt ? 1 : 0);
      painter.set1(program, 'uPixel', look.pixel > 0 ? look.pixel * (width / 1920) * 1.4 : 0);
    },
  };
}

export const SHOT_FX = 'shotFx';

/** What the host hands the shot effect each frame (`RenderState.effects[SHOT_FX]`): the director's `ShotFx`. */
export type ShotFxExtras = ShotFx;

const FX_CODES: Record<ShotFx['kind'], number> = { kaleido: 1, glitch: 2, echo: 3, radial: 4 };

/** The host data without the shot effect: what a frame that draws a transition gets. */
export function withoutShotFx(
  bag: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...bag };
  delete rest[SHOT_FX];
  return rest;
}

const fxOf = (bag: Readonly<Record<string, unknown>>): ShotFxExtras | null => {
  const fx = bag[SHOT_FX] as ShotFxExtras | null | undefined;
  return fx && fx.amount > 0 ? fx : null;
};

const FX_DECL = `uniform float uFxKind;
uniform float uFxAmount;
uniform float uFxVariant;
uniform float uFxSeed;
vec2 fxMirror(vec2 p) { return 1. - abs(1. - mod(p, 2.)); }`;

// Remaps uv before the scene is read: tiles and radial segments move the whole picture, a glitch displaces bands.
const FX_WARP = `vec2 fxScreen = uv;
  if (uFxKind > .5 && uFxKind < 1.5) {
    // Mirrored tiled kaleidoscope: the whole shot repeated 2x1, 2x2 or 4x2, every other tile flipped.
    vec2 tiles = uFxVariant < .5 ? vec2(2., 1.) : uFxVariant < 1.5 ? vec2(2., 2.) : vec2(4., 2.);
    vec2 t = uv * tiles;
    vec2 f = fract(t);
    vec2 flip = mod(floor(t), 2.);
    uv = mix(uv, mix(f, 1. - f, flip), uFxAmount);
  } else if (uFxKind > 3.5) {
    // Radial symmetry: 6 or 8 mirrored segments turning slowly around the centre.
    float n = uFxVariant < .5 ? 6. : 8.;
    float seg = 6.2831853 / n;
    vec2 p = (uv - .5) * aspect;
    float ang = atan(p.y, p.x) + uTime * .12 + uFxSeed * 6.2831853;
    float a = abs(mod(ang, seg) - seg * .5);
    vec2 q = length(p) * vec2(cos(a), sin(a));
    uv = mix(uv, fxMirror(q / aspect + .5), uFxAmount);
  } else if (uFxKind > 1.5 && uFxKind < 2.5) {
    // Shot glitch: horizontal bands thrown sideways for a few frames.
    float bands = 14. + floor(uFxSeed * 10.);
    float band = floor(uv.y * bands);
    float tick = floor(uTime * 30.);
    float r = hash21(vec2(band, tick + uFxSeed * 91.));
    uv.x += (r > .62 ? (r - .81) * .22 : 0.) * uFxAmount;
  }
  vec2 fxOffset = uv - fxScreen;`;

// Splits the channels (glitch) or lays fading, offset, zoomed ghost copies behind the picture (echo).
const FX_SAMPLE = `if (uFxKind > 1.5 && uFxKind < 2.5) {
    float split = (.012 + uFxSeed * .01) * uFxAmount;
    lr = texture(uImage, uv + vec2(split, 0.)).r;
    lb = texture(uImage, uv - vec2(split, 0.)).r;
  } else if (uFxKind > 2.5 && uFxKind < 3.5) {
    vec2 dir = vec2(uFxVariant < 1.5 ? (uFxVariant < .5 ? 1. : -1.) : 0., uFxVariant > 1.5 ? (uFxVariant < 2.5 ? 1. : -1.) : .35);
    for (int i = 1; i <= 3; i++) {
      float k = float(i);
      float zoom = 1. + k * .07;
      vec2 gp = (uv - .5) / zoom + .5 - dir * k * .045 * uFxAmount;
      float inside = step(0., gp.x) * step(gp.x, 1.) * step(0., gp.y) * step(gp.y, 1.);
      float w = pow(.55, k) * uFxAmount * inside;
      vec4 ghost = texture(uImage, gp);
      c0 = max(c0, ghost * w);
      lr = max(lr, ghost.r * w);
      lb = max(lb, ghost.r * w);
    }
  }`;

// The windows' light reads the screen position, not the remapped one (their own shockwave warp stays).
const FX_LIGHT = 'uv -= fxOffset;';

/**
 * Occasional mid-shot effects on the composite: mirrored tiled kaleidoscope, shot glitch (RGB split and displaced
 * bands), echo of ghost copies and radial symmetry. Fused: no render pass of its own, and not compiled in while the
 * host hands no effect. The director decides when; the renderer drops it under a transition.
 */
export function shotFxEffect(): PostEffect {
  return {
    id: SHOT_FX,
    hooks: { decl: FX_DECL, warp: FX_WARP, sample: FX_SAMPLE, light: FX_LIGHT },
    params: [],
    resolution: 'full',
    enabled: true,
    active: (frame) => fxOf(frame.extras) !== null,
    bind({ painter, program, frame }) {
      const fx = fxOf(frame.extras);
      painter.set1(program, 'uFxKind', fx ? FX_CODES[fx.kind] : 0);
      painter.set1(program, 'uFxAmount', fx?.amount ?? 0);
      painter.set1(program, 'uFxVariant', fx?.variant ?? 0);
      painter.set1(program, 'uFxSeed', fx?.seed ?? 0);
    },
  };
}

/**
 * VHS tape and letterbox, for looks that ask for them (`look.vhs`, `look.letterbox`). Tape: every scan line
 * jitters sideways a little, a tracking band rolls up the frame (displaced and speckled), the bottom lines tear
 * (head switching), the chroma bleeds sideways and the blacks lift. Letterbox: black bars top and bottom. Fused, and
 * not compiled in for looks without either.
 */
export function tapeEffect(): PostEffect {
  return {
    id: 'tape',
    hooks: {
      decl: `uniform float uVhs;
uniform float uLetterbox;`,
      warp: `if (uVhs > 0.) {
    float line = floor(uv.y * uRes.y / 2.);
    float tick = floor(uTime * 30.);
    uv.x += (hash21(vec2(line, tick)) - .5) * .0016 * uVhs;
    // The tracking band: a soft stripe rolling up over about seven seconds.
    float band = fract(uv.y * .9 - uTime * .14);
    float inBand = smoothstep(.0, .03, band) * smoothstep(.09, .05, band);
    uv.x += inBand * (hash21(vec2(line, tick + 7.)) - .3) * .012 * uVhs;
    // Head switching: the last lines of the frame tear sideways.
    float head = smoothstep(.035, .0, uv.y);
    uv.x += head * (.02 + .03 * hash21(vec2(tick, 3.))) * uVhs;
    // Sparse white dropouts: short horizontal streaks inside the band.
    extra += inBand * step(.992, hash21(vec2(floor(uv.x * uRes.x / 14.), line + tick))) * .35 * uVhs;
  }`,
      sample: `if (uVhs > 0.) {
    // Chroma bleeds sideways and the luminance softens, as on a tape.
    float bleed = (.003 + .004 * uVhs) * uVhs;
    lr = texture(uImage, uv + vec2(bleed, 0.)).r;
    lb = texture(uImage, uv - vec2(bleed * 1.5, 0.)).r;
    vec2 px = vec2(1.5 / uRes.x, 0.);
    c0 = mix(c0, (texture(uImage, uv - px) + c0 + texture(uImage, uv + px)) / 3., .7 * uVhs);
    accent = mix(accent, texture(uImage, uv - vec2(bleed * 2., 0.)).g, .6 * uVhs);
  }`,
      post: `if (uVhs > 0.) {
    float luma = dot(col, vec3(.299, .587, .114));
    col = mix(col, vec3(luma), .12 * uVhs);
    col = col * (1. - .07 * uVhs) + .03 * uVhs;
  }
  if (uLetterbox > 0.) {
    float y = gl_FragCoord.y / uRes.y;
    col *= step(uLetterbox, y) * step(y, 1. - uLetterbox);
  }`,
    },
    params: [],
    resolution: 'full',
    enabled: true,
    active: (frame) => (frame.look.vhs ?? 0) > 0 || (frame.look.letterbox ?? 0) > 0,
    bind({ painter, program, frame }) {
      painter.set1(program, 'uVhs', frame.look.vhs ?? 0);
      painter.set1(program, 'uLetterbox', frame.look.letterbox ?? 0);
    },
  };
}
