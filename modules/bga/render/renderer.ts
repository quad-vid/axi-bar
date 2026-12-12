// WebGL2 pipeline of the stage:
//   scene (reduced resolution, luminance/accent/cyan) → feedback trails → post chain to the screen
//   (bloom + anamorphic streak passes, then one fused composite: grading, CRT, pixelation, grain, flash and
//   whatever effects the host registered, e.g. the desktop light).
import {
  bloomEffect,
  crtEffect,
  gradingEffect,
  SHOT_FX,
  shotFxEffect,
  tapeEffect,
  withoutShotFx,
  type ShotFxExtras,
} from './effects';
import {
  createFullscreen,
  createProgram,
  createRowTexture,
  Painter,
  type Program,
  type Target,
} from './gl';
import { PostChain, type PostFrame } from './post';
import { SCENE_SHADERS, validateSceneShaders } from '../shaders/scene-shaders';
import { DEFAULT_COLLECTION, resolveLook, type Collection } from '../content/collections';
import { SCENES, type Look, type ParamDef, type SceneId } from '../content/scenes';
import { FEEDBACK } from '../shaders/shaders';
import { PALETTE } from '../content/theme';
import { TargetPool } from './targets';
import { transitionProgram } from './transition-programs';

export interface RenderState {
  time: number;
  shotTime: number;
  scene: SceneId;
  seed: number;
  variant: number;
  pace: number;
  bass: number;
  mid: number;
  high: number;
  level: number;
  kick: number;
  snare: number;
  hat: number;
  beatPhase: number;
  energy: number;
  bands: Float32Array;
  punch: number;
  flash: number;
  /** Host data for post effects, by effect id (the engine does not look inside). */
  effects?: Readonly<Record<string, unknown>>;
  /** The shot being transitioned away, or null (a cut). */
  from?: ShotLayer | null;
  /** Transition progress, already eased: 0 (all `from`) .. 1 (all the current shot). */
  mix?: number;
  /** The transition program (a kind in the registry) and its params by uniform name; default a dissolve. */
  transition?: { kind: string; params?: Readonly<Record<string, number>> };
}

/** The per-shot inputs of a scene pass. */
export interface ShotLayer {
  scene: SceneId;
  seed: number;
  variant: number;
  pace: number;
  shotTime: number;
}

const WARM_FX: ShotFxExtras = { kind: 'kaleido', amount: 1, variant: 0, seed: 0 };

/** A compiled transition pass and its params. */
interface TransitionPass {
  program: Program;
  params: Readonly<Record<string, ParamDef>>;
}

/** What the renderer draws into: a canvas (HTML or offscreen) or a ready WebGL2 context. */
export type RenderSurface = HTMLCanvasElement | OffscreenCanvas | WebGL2RenderingContext;

export interface RendererOptions {
  collection?: Collection;
  /** The target pool to use (default: a new one). Lets a test or a host observe the targets in use. */
  pool?: TargetPool;
}

export class Renderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly vao: WebGLVertexArrayObject;
  private readonly scenes = new Map<SceneId, Program>();
  private readonly feedback: Program;
  /** Transition programs, compiled ahead of time by `prepareTransition` (lazily only as a last resort). */
  private readonly transitions = new Map<string, Program>();
  /** Kinds whose program failed to compile: they draw a cut. */
  private readonly failedTransitions = new Set<string>();
  private readonly warned = new Set<string>();
  /** Where the renderer reports a transition kind it does not know (it then draws a cut). */
  warn: (message: string) => void = () => undefined;
  private readonly painter: Painter;
  private readonly pool: TargetPool;
  /** The post effects, in order. The host registers its own with `renderer.post.add(...)`. */
  readonly post: PostChain;
  private readonly spectrum: WebGLTexture;
  private readonly specBytes = new Uint8Array(48);
  private readonly float: boolean;
  /** The ping-pong pair of the feedback trails: [next to write, last written]. */
  private trails: [Target, Target] | undefined;
  /** The host data of the last frame, to warm up the composites of scenes that are not on screen yet. */
  private extras: Readonly<Record<string, unknown>> = {};
  private width = 0;
  private height = 0;
  private scale = 0.5;

  /**
   * Throws when the surface has no WebGL2, a scene has no shader, or a base program (feedback, the base composite:
   * bloom + grading) does not compile, so a broken pipeline fails here (the stage falls back to an empty stage)
   * and not on every frame.
   */
  private collection: Collection;

  constructor(surface: RenderSurface, options: RendererOptions = {}) {
    this.collection = options.collection ?? DEFAULT_COLLECTION;
    const gl =
      'getContext' in surface
        ? surface.getContext('webgl2', {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
            preserveDrawingBuffer: false,
            powerPreference: 'high-performance',
          })
        : surface;
    if (!gl) throw new Error('WebGL2 is not available');
    validateSceneShaders(SCENES);
    this.gl = gl;
    this.float = this.gl.getExtension('EXT_color_buffer_float') !== null;
    this.vao = createFullscreen(this.gl);
    this.feedback = createProgram(this.gl, FEEDBACK, 'feedback');
    this.spectrum = createRowTexture(this.gl, 48);
    this.painter = new Painter(this.gl);
    this.pool = options.pool ?? new TargetPool(this.gl, this.float);
    this.post = new PostChain(this.gl);
    this.post.add(bloomEffect());
    this.post.add(gradingEffect());
    this.post.add(crtEffect());
    this.post.add(shotFxEffect());
    this.post.add(tapeEffect());
    // Fail fast: the base composite (no CRT, no host effect yet).
    this.post.prepare(this.frameOf(null, resolveLook(this.collection, 'black'), {}));
  }

  /**
   * Compiles one scene program now (call ahead of time so a cut never stalls), and the composites its look needs
   * (without host effects and with `extras`, default the last frame's), so its first frame compiles nothing.
   * Throws when the scene program does not compile: only a scene error fails a scene. A composite error is
   * reported once through `warn` (the frame then draws black) and does not fail the scene.
   */
  prepare(scene: SceneId, extras: Readonly<Record<string, unknown>> = this.extras): boolean {
    this.compileScene(scene);
    try {
      this.post.prepare(this.frameOf(null, resolveLook(this.collection, scene), {}));
      this.post.prepare(this.frameOf(null, resolveLook(this.collection, scene), extras));
      // The variants with a shot effect, so its first frame compiles nothing.
      const look = resolveLook(this.collection, scene);
      this.post.prepare(this.frameOf(null, look, { [SHOT_FX]: WARM_FX }));
      this.post.prepare(this.frameOf(null, look, { ...extras, [SHOT_FX]: WARM_FX }));
    } catch (error) {
      this.warnOnce('post', `bga: post composite failed to compile: ${messageOf(error)}`);
    }
    return true;
  }

  /**
   * Switches the collection: its looks and palette apply from the next frame. Prepare its scenes (`prepare`) first
   * so the first cut into one of them compiles nothing.
   */
  setCollection(collection: Collection): void {
    this.collection = collection;
  }

  private compileScene(scene: SceneId): void {
    if (this.scenes.has(scene)) return;
    this.scenes.set(scene, createProgram(this.gl, SCENE_SHADERS[scene], `scene ${scene}`));
  }

  private warnOnce(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warn(message);
  }

  /**
   * Compiles the program of a transition kind now (call ahead of time so the first transition never stalls).
   * A cut needs none. Returns false for a kind that is unknown or fails to compile; a failure is reported through
   * `warn` once and the kind then draws a cut.
   */
  prepareTransition(kind: string): boolean {
    const def = transitionProgram(kind);
    if (def?.shader == null) return def !== undefined;
    if (this.transitions.has(kind)) return true;
    if (this.failedTransitions.has(kind)) return false;
    try {
      this.transitions.set(kind, createProgram(this.gl, def.shader, `transition ${kind}`));
      return true;
    } catch (error) {
      this.failedTransitions.add(kind);
      this.warn(
        `bga: transition "${kind}" failed to compile, cutting instead: ${messageOf(error)}`,
      );
      return false;
    }
  }

  /** Whether the targets were built for this render scale. */
  isScaled(scale: number): boolean {
    return this.scale === scale;
  }

  resize(width: number, height: number, scale: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height && scale === this.scale && this.trails) return;
    this.width = w;
    this.height = h;
    this.scale = scale;
    this.painter.width = this.width;
    this.painter.height = this.height;
    this.pool.dispose();
    const sw = Math.max(16, Math.round(this.width * scale));
    const sh = Math.max(16, Math.round(this.height * scale));
    this.post.setBase(sw, sh);
    this.trails = [this.pool.acquire(sw, sh), this.pool.acquire(sw, sh)];
  }

  private frameOf(
    s: RenderState | null,
    look: Look,
    extras: Readonly<Record<string, unknown>>,
  ): PostFrame {
    return {
      time: s?.time ?? 0,
      flash: s?.flash ?? 0,
      kick: s?.kick ?? 0,
      bass: s?.bass ?? 0,
      level: s?.level ?? 0,
      width: this.width,
      height: this.height,
      look,
      palette: this.collection.style.palette ?? PALETTE,
      extras,
    };
  }

  render(s: RenderState): void {
    const gl = this.gl;
    const trails = this.trails;
    if (!trails || gl.isContextLost()) return;
    this.compileScene(s.scene);
    const { painter, pool } = this;
    // What the transition draws: a program for a kind that has one and whose outgoing scene compiles; otherwise a cut.
    const mix = s.from ? Math.min(Math.max(s.mix ?? 1, 0), 1) : 1;
    let program: TransitionPass | null = null;
    if (s.from && mix < 1) {
      program = this.transitionOf(s.transition?.kind ?? 'dissolve');
      if (program) this.compileScene(s.from.scene);
    }
    // During the first half of a transition that is really drawn, the outgoing shot keeps its look (tint, CRT,
    // mosaic); a cut uses the incoming look.
    const look = resolveLook(
      this.collection,
      program && s.from && mix < 0.5 ? s.from.scene : s.scene,
    );
    gl.bindVertexArray(this.vao);

    for (let i = 0; i < 48; i++) this.specBytes[i] = Math.round((s.bands[i] ?? 0) * 255);
    gl.bindTexture(gl.TEXTURE_2D, this.spectrum);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 48, 1, gl.RED, gl.UNSIGNED_BYTE, this.specBytes);

    // 1. Scene (and, during a transition, the outgoing one, mixed by the program of the transition's kind).
    // Everything acquired here is returned at the end of the frame, also when a pass throws.
    const [next, prev] = trails;
    let source!: Target;
    pool.scope(() => {
      const scene = pool.acquire(next.width, next.height);
      this.scenePass(
        s,
        { scene: s.scene, seed: s.seed, variant: s.variant, pace: s.pace, shotTime: s.shotTime },
        scene,
      );
      source = scene;
      if (s.from && program) {
        const sceneB = pool.acquire(next.width, next.height);
        this.scenePass(s, s.from, sceneB);
        const mixed = pool.acquire(next.width, next.height);
        const d = program.program;
        painter.use(d, mixed);
        painter.set2(d, 'uRes', mixed.width, mixed.height);
        painter.set1(d, 'uProgress', mix);
        painter.set1(d, 'uTime', s.time);
        for (const [name, def] of Object.entries(program.params)) {
          painter.set1(d, name, s.transition?.params?.[name] ?? def.default);
        }
        painter.tex(d, 'uFrom', 0, sceneB.tex);
        painter.tex(d, 'uTo', 1, scene.tex);
        painter.draw();
        source = mixed;
      }

      // 2. Trails (ping-pong): the pair is held across frames, outside the scope.
      const fb = this.feedback;
      painter.use(fb, next);
      painter.set2(fb, 'uRes', next.width, next.height);
      painter.set1(fb, 'uTrail', look.trail);
      painter.set1(fb, 'uZoom', look.zoom + s.punch * 0.01);
      painter.tex(fb, 'uScene', 0, source.tex);
      painter.tex(fb, 'uPrev', 1, prev.tex);
      painter.draw();
    });
    this.trails = [prev, next];

    // 3. Post chain to the screen.
    // A shot effect starts and ends inside a shot: a frame that draws a transition never has one.
    this.extras = program ? withoutShotFx(s.effects) : (s.effects ?? {});
    // A variant of the composite that fails to compile (or a failing pass) is reported once and the frame is black,
    // instead of throwing on every frame.
    try {
      this.post.render(painter, pool, next, this.frameOf(s, look, this.extras));
    } catch (error) {
      this.warnOnce('post', `bga: post chain failed, drawing black: ${messageOf(error)}`);
      this.drawBlack();
    }
    gl.bindVertexArray(null);
  }

  private drawBlack(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** The compiled pass of a transition kind; null for a cut or, with a warning, for a kind nobody registered. */
  private transitionOf(kind: string): TransitionPass | null {
    const def = transitionProgram(kind);
    if (!def) {
      this.warnOnce(`transition:${kind}`, `bga: unknown transition "${kind}", cutting instead`);
      return null;
    }
    if (def.shader === null) return null;
    if (!this.prepareTransition(kind)) return null;
    return { program: this.transitions.get(kind)!, params: def.params };
  }

  private scenePass(s: RenderState, layer: ShotLayer, target: Target): void {
    const gl = this.gl;
    const scene = this.scenes.get(layer.scene)!;
    const p = this.painter;
    p.use(scene, target);
    p.set2(scene, 'uRes', target.width, target.height);
    p.set1(scene, 'uTime', s.time);
    p.set1(scene, 'uShotT', layer.shotTime);
    p.set1(scene, 'uSeed', layer.seed);
    p.set1(scene, 'uPace', layer.pace);
    p.set1(scene, 'uBass', s.bass);
    p.set1(scene, 'uMid', s.mid);
    p.set1(scene, 'uHigh', s.high);
    p.set1(scene, 'uLevel', s.level);
    p.set1(scene, 'uKick', s.kick);
    p.set1(scene, 'uSnare', s.snare);
    p.set1(scene, 'uHat', s.hat);
    p.set1(scene, 'uBeat', s.beatPhase);
    p.set1(scene, 'uPunch', s.punch);
    p.set1(scene, 'uEnergy', s.energy);
    const variant = scene.uniforms.get('uVariant');
    if (variant) gl.uniform1i(variant, layer.variant);
    p.tex(scene, 'uSpec', 0, this.spectrum);
    p.draw();
  }

  dispose(): void {
    const gl = this.gl;
    this.pool.dispose();
    this.post.dispose();
    for (const p of this.scenes.values()) gl.deleteProgram(p.program);
    for (const p of [this.feedback, ...this.transitions.values()]) gl.deleteProgram(p.program);
    gl.deleteTexture(this.spectrum);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
