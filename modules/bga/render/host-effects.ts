// Post effects that belong to the host (the stage), not to the engine: the desktop light. The engine never
// sees GlazeWM; the stage registers this effect into the chain and feeds it through `RenderState.effects`.
import type { ParamDef } from '../content/scenes';
import type { PostEffect } from './post';

/** Max windows the effect knows about. */
export const MAX_WINDOWS = 12;

export const WINDOWS_EFFECT = 'windows';

/** What the host hands the window effect each frame. */
export interface WindowsExtras {
  /** Halos and light shafts on. (A shockwave still finishes after this goes off.) */
  on: boolean;
  /** Window rects in uv (origin bottom-left): x, y, w, h per window. */
  windows: Float32Array;
  count: number;
  focused: number;
  /** Shockwave centre (uv) and remaining life 0..1. */
  shock: readonly [number, number, number];
  /** Where the light shafts come from (uv). */
  light: readonly [number, number];
  /** Device pixels per CSS pixel: Windows' window borders and corner radius scale with it. */
  pixelRatio: number;
}

const PARAMS = {
  inset: {
    type: 'float',
    min: 0,
    max: 32,
    default: 8,
    step: 1,
    label: 'Invisible resize border (CSS px)',
  },
  radius: {
    type: 'float',
    min: 0,
    max: 32,
    default: 8,
    step: 1,
    label: 'Corner radius (CSS px)',
  },
} satisfies Record<string, ParamDef>;

const N = String(MAX_WINDOWS);

const DECL = `uniform float uBass;
uniform float uLevel;
uniform float uWindowsOn;
uniform int uWindowCount;
uniform vec4 uWindows[${N}];
uniform int uFocused;
/** Window frame correction, in frame-height units: x = inset, y = corner radius. */
uniform vec2 uFrame;
uniform vec3 uShock;
uniform vec2 uLight;
float sdBox2(vec2 p, vec2 b) { vec2 q = abs(p) - b; return length(max(q, 0.)) + min(max(q.x, q.y), 0.); }

/**
 * Distance (frame-height units) to the nearest window, and which one. GlazeWM reports square rects that
 * include Windows' invisible resize borders, while the visible window is smaller and has round corners:
 * the rect is inset and rounded so its corners and the real gaps count as outside and get the light.
 * Over-insetting is harmless, opaque windows cover it.
 */
float windowDist(vec2 uv, out int which) {
  float d = 1e9; which = -1;
  vec2 aspect = vec2(uRes.x / uRes.y, 1.);
  for (int i = 0; i < ${N}; i++) {
    if (i >= uWindowCount) break;
    vec4 w = uWindows[i];
    vec2 c = (w.xy + w.zw * .5) * aspect;
    vec2 extent = max(w.zw * .5 * aspect - uFrame.x - uFrame.y, vec2(0.));
    float di = sdBox2(uv * aspect - c, extent) - uFrame.y;
    if (di < d) { d = di; which = i; }
  }
  return d;
}

bool occluded(vec2 uv) {
  int which;
  return windowDist(uv, which) < 0.;
}`;

// A ring that refracts and lights the frame.
const WARP = `float ring = 0.;
  if (uShock.z > 0.) {
    vec2 d = (uv - uShock.xy) * aspect;
    float r = length(d);
    float radius = (1. - uShock.z) * 1.6;
    float k = exp(-abs(r - radius) * 28.) * uShock.z;
    ring = k;
    uv -= normalize(d + 1e-5) / aspect * k * .02;
  }
  extra = ring * 1.4;`;

// Halos around windows (outside them only), shafts through the gaps, focus glow.
const LIGHT = `if (uWindowsOn > .5 && uWindowCount > 0) {
    int which;
    float d = windowDist(uv, which);
    float outside = step(0., d);
    float halo = exp(-d * 55.) * outside * (.18 + uBass * .55);
    if (which == uFocused) { halo *= 1.6; accent += exp(-d * 90.) * outside * uKick * .8; }
    // Light shafts from uLight: march toward it and count how much of the way is open.
    vec2 toL = uLight - uv;
    float open = 0.;
    for (int s = 1; s <= 14; s++) {
      vec2 p = uv + toL * (float(s) / 14.);
      open += occluded(p) ? 0. : 1.;
    }
    float shaft = pow(open / 14., 6.) * exp(-length(toL * aspect) * 1.6) * outside;
    extra += halo + shaft * (.25 + uLevel * .6 + uKick * .4);
  }`;

function extrasOf(bag: Readonly<Record<string, unknown>>): WindowsExtras | undefined {
  return bag[WINDOWS_EFFECT] as WindowsExtras | undefined;
}

/** Halos, light shafts and shockwave: fused into the composite, no pass of its own. */
export function windowsEffect(): PostEffect {
  return {
    id: WINDOWS_EFFECT,
    hooks: { decl: DECL, warp: WARP, light: LIGHT },
    params: Object.values(PARAMS),
    resolution: 'full',
    enabled: true,
    active(frame) {
      const e = extrasOf(frame.extras);
      return !!e && (e.on || e.shock[2] > 0);
    },
    bind({ painter, program, frame }) {
      const e = extrasOf(frame.extras);
      if (!e) return;
      const gl = painter.gl;
      painter.set1(program, 'uBass', frame.bass);
      painter.set1(program, 'uLevel', frame.level);
      painter.set1(program, 'uWindowsOn', e.on ? 1 : 0);
      const count = program.uniforms.get('uWindowCount');
      if (count) gl.uniform1i(count, Math.min(e.count, MAX_WINDOWS));
      const focused = program.uniforms.get('uFocused');
      if (focused) gl.uniform1i(focused, e.focused);
      const windows = program.uniforms.get('uWindows');
      if (windows) gl.uniform4fv(windows, e.windows, 0, MAX_WINDOWS * 4);
      const shock = program.uniforms.get('uShock');
      if (shock) gl.uniform3f(shock, e.shock[0], e.shock[1], e.shock[2]);
      painter.set2(program, 'uLight', e.light[0], e.light[1]);
      painter.set2(
        program,
        'uFrame',
        (PARAMS.inset.default * e.pixelRatio) / frame.height,
        (PARAMS.radius.default * e.pixelRatio) / frame.height,
      );
    },
  };
}
