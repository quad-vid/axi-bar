// The post chain: an ordered list of effects that turns the rendered image into the final frame.
//
// An effect can contribute in two ways:
//   - `pass`: its own render passes into pooled targets (bloom, streak). The targets it returns are bound as
//     samplers of the composite and go back to the pool after the frame.
//   - `hooks`: GLSL snippets fused into the single composite pass (grading, CRT, the host's window light).
//     A point effect costs no pass of its own, and one that is disabled or inactive is not even compiled in.
// The composite is the last pass. Its program is composed from the effects active in the frame and cached
// by that set, so a variant is compiled once.
import { createProgram, type Painter, type Program, type Target } from './gl';
import { validateParams, type Look, type ParamDef } from '../content/scenes';
import type { Palette } from '../content/theme';
import type { TargetPool } from './targets';

export type Resolution = 'full' | 'half' | 'quarter';

/** Where in the composite a snippet goes, in pipeline order. */
export type HookPoint = 'decl' | 'pixel' | 'warp' | 'sample' | 'light' | 'grade' | 'post';
const HOOK_ORDER: readonly HookPoint[] = [
  'decl',
  'pixel',
  'warp',
  'sample',
  'light',
  'grade',
  'post',
];

/** What an effect sees of the frame. */
export interface PostFrame {
  time: number;
  flash: number;
  kick: number;
  bass: number;
  level: number;
  /** Screen size in device pixels. */
  width: number;
  height: number;
  look: Look;
  /** The grading palette of the frame (the collection's). */
  palette: Palette;
  /** Per-effect data from the host, by effect id. */
  extras: Readonly<Record<string, unknown>>;
}

export interface PassContext {
  painter: Painter;
  pool: TargetPool;
  /** The image going into the chain. */
  image: Target;
  frame: PostFrame;
  resolution: Resolution;
  /** Size in pixels of a resolution, relative to the render size. */
  size(resolution: Resolution): [number, number];
  /** A program compiled once per source for the lifetime of the chain. */
  program(source: string): Program;
}

export interface BindContext {
  painter: Painter;
  /** The composite program, already in use. */
  program: Program;
  frame: PostFrame;
}

export interface PostEffect {
  id: string;
  hooks: Partial<Record<HookPoint, string>>;
  /** Tunable parameters, validated on `add`. Editor-facing metadata: nothing consumes them yet. */
  params: readonly ParamDef[];
  resolution: Resolution;
  enabled: boolean;
  /** Per-frame gate on top of `enabled` (the look or the host's data decide). Absent: always active. */
  active?(frame: PostFrame): boolean;
  /** Renders into pooled targets and returns them by the sampler uniform they feed. */
  pass?(ctx: PassContext): Record<string, Target>;
  /** Sets the uniforms of the effect's hooks on the composite. */
  bind?(ctx: BindContext): void;
}

/** The composite program with the hooks of the given effects (already in chain order) in place. */
export function composeSource(effects: readonly PostEffect[]): string {
  const at = (point: HookPoint): string =>
    effects
      .map((e) => e.hooks[point])
      .filter((code): code is string => !!code)
      .join('\n');
  const [decl, pixel, warp, sample, light, grade, post] = HOOK_ORDER.map(at);
  return `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform vec2 uRes;
uniform float uTime;
uniform float uFlash;
uniform float uKick;
out vec4 outColor;
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
${decl}

void main() {
  vec2 frag = gl_FragCoord.xy;
  ${pixel}
  vec2 uv = frag / uRes;
  vec2 aspect = vec2(uRes.x / uRes.y, 1.);
  float extra = 0.;
  ${warp}

  float ca = .0015 + uKick * .004;
  vec4 c0 = texture(uImage, uv);
  float lr = texture(uImage, uv + vec2(ca, 0.)).r;
  float lb = texture(uImage, uv - vec2(ca, 0.)).r;
  float glow = 0.;
  float accent = c0.g;
  ${sample}
  float cyan = c0.b;
  ${light}

  float l = c0.r + glow + extra;
  vec3 col = vec3(l);
  ${grade}
  ${post}
  float grain = hash21(gl_FragCoord.xy + fract(uTime) * 100.) - .5;
  col += grain * .045;
  col *= 1. - .35 * pow(length(uv - .5) * 1.25, 2.5);
  col = mix(col, vec3(1.), clamp(uFlash, 0., 1.));
  outColor = vec4(clamp(col, 0., 1.), 1.);
}
`;
}

export class PostChain {
  private readonly effects: PostEffect[] = [];
  private readonly variants = new Map<string, Program>();
  private readonly programs = new Map<string, Program>();
  /** Variants that failed to compile, so a broken one is not recompiled on every frame. */
  private readonly broken = new Map<string, Error>();
  private baseW = 16;
  private baseH = 16;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** Adds an effect at the end of the chain, or at `index`. */
  add(effect: PostEffect, index = this.effects.length): void {
    if (this.effects.some((e) => e.id === effect.id))
      throw new Error(`duplicate post effect id "${effect.id}": every effect id must be unique`);
    validateParams(`post effect "${effect.id}"`, effect.params);
    this.effects.splice(index, 0, effect);
  }

  /** Editor API: turns an effect on or off by id (the stage does not call it). */
  setEnabled(id: string, enabled: boolean): void {
    const effect = this.effects.find((e) => e.id === id);
    if (!effect) throw new Error(`unknown post effect "${id}"`);
    effect.enabled = enabled;
  }

  /** Render size the resolutions are relative to. */
  setBase(width: number, height: number): void {
    this.baseW = width;
    this.baseH = height;
  }

  /** Compiles the composite this frame would use, so the first real frame never stalls on it. */
  prepare(frame: PostFrame): void {
    this.variant(this.activeFor(frame));
  }

  render(painter: Painter, pool: TargetPool, image: Target, frame: PostFrame): void {
    const active = this.activeFor(frame);
    // Resolve the composite first: a variant that does not compile throws before any pass is spent.
    const program = this.variant(active);
    // Every target a pass acquires (returned or not) goes back to the pool after the frame, even if a pass throws.
    pool.scope(() => {
      const samplers: [string, Target][] = [];
      for (const effect of active) {
        if (!effect.pass) continue;
        const out = effect.pass({
          painter,
          pool,
          image,
          frame,
          resolution: effect.resolution,
          size: (r) => this.size(r),
          program: (source) => this.program(source),
        });
        for (const [name, target] of Object.entries(out)) samplers.push([name, target]);
      }
      painter.use(program, null);
      painter.set2(program, 'uRes', frame.width, frame.height);
      painter.set1(program, 'uTime', frame.time);
      painter.set1(program, 'uFlash', frame.flash);
      painter.set1(program, 'uKick', frame.kick);
      painter.tex(program, 'uImage', 0, image.tex);
      samplers.forEach(([name, target], i) => {
        painter.tex(program, name, i + 1, target.tex);
      });
      for (const effect of active) effect.bind?.({ painter, program, frame });
      painter.draw();
    });
  }

  dispose(): void {
    for (const p of [...this.variants.values(), ...this.programs.values()])
      this.gl.deleteProgram(p.program);
    this.variants.clear();
    this.programs.clear();
  }

  private activeFor(frame: PostFrame): PostEffect[] {
    return this.effects.filter((e) => e.enabled && (e.active?.(frame) ?? true));
  }

  private variant(active: readonly PostEffect[]): Program {
    const key = active.map((e) => e.id).join(',');
    let program = this.variants.get(key);
    if (!program) {
      const error = this.broken.get(key);
      if (error) throw error;
      try {
        program = createProgram(this.gl, composeSource(active), 'post');
      } catch (e) {
        this.broken.set(key, e instanceof Error ? e : new Error(String(e)));
        throw e;
      }
      this.variants.set(key, program);
    }
    return program;
  }

  private program(source: string): Program {
    let program = this.programs.get(source);
    if (!program) {
      program = createProgram(this.gl, source, 'post pass');
      this.programs.set(source, program);
    }
    return program;
  }

  private size(resolution: Resolution): [number, number] {
    if (resolution === 'full') return [this.baseW, this.baseH];
    const div = resolution === 'half' ? 2 : 4;
    return [Math.max(8, Math.round(this.baseW / div)), Math.max(8, Math.round(this.baseH / div))];
  }
}
