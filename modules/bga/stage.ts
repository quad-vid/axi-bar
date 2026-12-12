// The stage entry: a full-screen BGA behind the windows, cut live to what the default device plays.
//   spectrum provider → Engine (Analyzer + Director + transitions) → Renderer (WebGL2) + Overlay (2D)
//   media provider    → track title/artist (cards, seeds)
//   glazewm provider  → window rects (halos, light shafts), focus shockwaves, workspace title cards
//   a collection with `speakers` (S3RL Classic) also gets a 2D layer of side speakers on top of both.
import type { StageContext } from '../../core/sdk/types';
import type { Analysis, InputFrame } from './engine/audio';
import type { DirectorEvent, Direction, Shot } from './engine/director';
import { Engine } from './engine/engine';
import { FlashEnvelope } from './engine/flash';
import { Overlay } from './overlay/overlay';
import { Speakers } from './overlay/speakers';
import { speakersVisible } from './content/s3rl';
import {
  MAX_WINDOWS,
  WINDOWS_EFFECT,
  windowsEffect,
  type WindowsExtras,
} from './render/host-effects';
import { SHOT_FX } from './render/effects';
import { Renderer, type ShotLayer } from './render/renderer';
import { collectionOf, type Collection } from './content/collections';
import { SCENES, sceneOf, type SceneId } from './content/scenes';
import { ULTRAMARINE_TEXT, hash } from './content/theme';
import { transitionKinds } from './render/transition-programs';
import { diffDesktop, packRects, readDesktop, type Desktop } from './host/windows';
import { readSettings, readTrack, type BgaCommand, type BgaState } from './host/shared';

const SHOCK_S = 0.9;
/** Without a spectrum frame for this long the stage treats the input as silence. */
const STALE_S = 1.5;
/** Length of the speaker layer's zoom smear on a drop (s). */
const WARP_S = 0.45;

export function mountStage(target: HTMLElement, ctx: StageContext): () => void {
  const doc = target.ownerDocument;
  const view = doc.defaultView ?? window;
  const canvas = doc.createElement('canvas');
  const layer = doc.createElement('canvas');
  const place = (c: HTMLCanvasElement): void => {
    c.style.position = 'absolute';
    c.style.inset = '0';
    c.style.width = '100%';
    c.style.height = '100%';
    c.style.display = 'block';
  };
  place(canvas);
  place(layer);
  layer.style.pointerEvents = 'none';
  target.style.background = '#000';
  target.append(canvas, layer);

  let settings = readSettings(ctx.settings.get());
  let collection: Collection = collectionOf(settings.collection);
  let renderer: Renderer;
  try {
    renderer = new Renderer(canvas, { collection });
    renderer.warn = (message) => ctx.log.warn(message);
    // The desktop light is the host's: the engine renders it through the post chain but never reads GlazeWM.
    renderer.post.add(windowsEffect());
  } catch (error) {
    ctx.log.error(`bga: ${error instanceof Error ? error.message : String(error)}`);
    target.textContent = '';
    return () => undefined;
  }
  const overlay = new Overlay(layer, collection.style.text ?? ULTRAMARINE_TEXT);
  // The host owns the wall clock: it picks the seed and stamps every frame; the engine reads neither.
  const engine = new Engine({ seed: Date.now() & 0xffff, collection });
  engine.warn = (message) => ctx.log.warn(message);

  // The side speakers (collections with a `speakers` plan): the topmost canvas, over the scene and the overlay.
  let speakersCanvas: HTMLCanvasElement | null = null;
  let speakers: Speakers | null = null;
  /** Whether they are on screen: decided on cuts only (a hard cut, no fade). */
  let speakersOn = false;
  /** Shots since the track's opening began (-1: none yet); a cut makes it the new shot's index. */
  let shotIndex = -1;
  let trackSeed = hash('|');
  let warpAt = -Infinity;
  let lastSection = '';

  let analysis: Analysis | null = null;
  let direction: Direction | null = null;
  let lastFrameAt = -Infinity;
  const flashes = new FlashEnvelope();
  let desktop: Desktop | null = null;
  let shock: [number, number, number] = [0.5, 0.5, 0];
  let shockAt = -Infinity;
  let trackKey = '';
  let failedScenes = new Set<SceneId>();
  let disposed = false;
  let raf = 0;
  let lastRender = 0;

  // Host data of the windows-on variant of the composite, so the first shockwave does not compile it.
  const warmExtras = {
    [WINDOWS_EFFECT]: {
      on: true,
      windows: new Float32Array(MAX_WINDOWS * 4),
      count: 0,
      focused: 0,
      shock: [0.5, 0.5, 0],
      light: [0.5, 1],
      pixelRatio: 1,
    } satisfies WindowsExtras,
  };

  const prepared = new Set<SceneId>();
  const prepare = (scene: SceneId) => (): void => {
    if (prepared.has(scene)) return;
    prepared.add(scene);
    try {
      renderer.prepare(scene, warmExtras);
    } catch (error) {
      failedScenes = new Set([...failedScenes, scene]);
      ctx.log.error(`bga: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  // The scenes a collection can show: its pool and every sequence scene (title cards, black, the end card...).
  const scenesOf = (c: Collection): SceneId[] =>
    SCENES.filter((s) => c.scenes.includes(s) || !sceneOf(s).playable);

  // Warm-up, one program per frame: the collection's scenes, then every transition program (a cut has none).
  // Another collection's scenes compile when it is chosen.
  const pendingCompile: (() => void)[] = [
    ...scenesOf(collection).map(prepare),
    // A failing transition compile is logged by the renderer (`warn`) and that kind cuts instead.
    ...transitionKinds()
      .filter((kind) => kind !== 'cut')
      .map((kind) => () => void renderer.prepareTransition(kind)),
  ];

  const now = (): number => view.performance.now() / 1000;

  const handle = (d: Direction): void => {
    direction = d;
    if (d.flash > 0) flashes.trigger(now());
    if (d.cut) {
      shotIndex++;
      const a = analysis;
      if (speakersCanvas && collection.speakers) {
        speakersOn = speakersVisible(
          {
            seed: trackSeed,
            shotIndex,
            scene: d.shot.scene,
            section: a?.section ?? 'silence',
            // A cut on a beat, or any cut while the tempo is not trusted (no grid to land on).
            onBeat: !a || a.beat || a.confidence <= 0.35,
            // Only a hard cut moves them; through a dissolve or glitch they hold (the references never fade them).
            hard: d.transition.kind === 'cut',
            prev: speakersOn,
          },
          collection.speakers,
        );
        speakersCanvas.style.display = speakersOn ? 'block' : 'none';
      }
    }
  };

  /** Creates or removes the speakers layer to match a collection. */
  const setSpeakers = (c: Collection): void => {
    if (!c.speakers) {
      speakersCanvas?.remove();
      speakersCanvas = null;
      speakers = null;
      speakersOn = false;
      return;
    }
    if (speakersCanvas) return;
    try {
      const el = doc.createElement('canvas');
      speakers = new Speakers(el, canvas);
      speakers.setSeed(trackSeed, now());
      place(el);
      el.style.pointerEvents = 'none';
      el.style.display = 'none';
      target.appendChild(el);
      speakersCanvas = el;
      speakersOn = false;
      // Joining mid-track: the opening sequence is not replayed, the schedule starts after it.
      shotIndex = Math.max(shotIndex, c.speakers.openingShots - 1);
      sizeSpeakers();
    } catch (error) {
      speakers = null;
      ctx.log.error(`bga: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const sizeSpeakers = (): void => {
    if (speakers && speakersCanvas) speakers.resize(canvas.width, canvas.height);
  };

  const shotLayer = (shot: Shot, shotTime: number): ShotLayer => ({
    scene: failedScenes.has(shot.scene) ? 'black' : shot.scene,
    seed: shot.seed,
    variant: shot.variant,
    pace: shot.pace * settings.speed,
    shotTime,
  });

  const onFrame = (frame: InputFrame): void => {
    lastFrameAt = now();
    // Transition progress runs on this render clock (see Engine): a dissolve lasts its seconds on screen.
    const d = engine.push(frame, now());
    analysis = engine.analysis;
    handle(d);
  };

  const send = (e: DirectorEvent): void => {
    engine.event(e);
  };

  const releases: (() => void)[] = [];
  releases.push(
    ctx.providers.get('spectrum').subscribe((value) => {
      const f = value as { t?: unknown; rms?: unknown; silent?: unknown; bands?: unknown } | null;
      if (!f || typeof f.t !== 'number' || !Array.isArray(f.bands)) return;
      onFrame({
        t: f.t,
        rms: Number(f.rms) || 0,
        silent: f.silent === true,
        bands: f.bands as number[],
      });
    }),
  );
  releases.push(
    ctx.providers.get('media').subscribe((value) => {
      const track = readTrack(value);
      const key = track ? `${track.title}\u0000${track.artist}` : '';
      if (key === trackKey) return;
      trackKey = key;
      engine.setTrack(track?.title, track?.artist);
      // The director reseeds from the same name; the speakers' schedule restarts with its opening.
      trackSeed = hash(`${track?.title ?? ''}|${track?.artist ?? ''}`);
      shotIndex = -1;
      speakers?.setSeed(trackSeed, now());
    }),
  );
  releases.push(
    ctx.providers.get('glazewm').subscribe((value) => {
      const next = readDesktop(value);
      if (!next) return;
      if (settings.windows) {
        for (const e of diffDesktop(desktop, next)) {
          if (e.type === 'workspace') send({ type: 'workspace', name: e.name });
          else if (e.type === 'focus') {
            send({ type: 'focus', process: e.process });
            shock = [e.x, e.y, 1];
            shockAt = now();
          } else {
            send({ type: 'window' });
            shock = [e.x, e.y, 1];
            shockAt = now();
          }
        }
      }
      if (desktop?.workspace !== next.workspace || desktop.rects.length !== next.rects.length) {
        send({ type: 'desk', workspace: next.workspace, windows: next.rects.length });
      }
      desktop = next;
    }),
  );
  releases.push(
    ctx.settings.onChange((value) => {
      settings = readSettings(value);
      if (settings.collection !== collection.id) {
        // A new collection: compile its scenes (one per frame), then switch and cut to it at once.
        const next = collectionOf(settings.collection);
        collection = next;
        pendingCompile.push(...scenesOf(next).map(prepare), () => {
          if (collection !== next) return;
          engine.setCollection(next);
          renderer.setCollection(next);
          overlay.setTheme(next.style.text ?? ULTRAMARINE_TEXT);
          setSpeakers(next);
          send({ type: 'next' });
        });
      }
    }),
  );
  releases.push(
    ctx.on('cmd', (data) => {
      const cmd = data as BgaCommand | null;
      if (!cmd || typeof cmd !== 'object') return;
      if (cmd.action === 'next') send({ type: 'next' });
      else if (cmd.action === 'flash') send({ type: 'flash' });
      else if (cmd.action === 'lock') {
        const scene = SCENES.includes(cmd.scene as SceneId) ? (cmd.scene as SceneId) : null;
        send({ type: 'lock', scene });
      } else if (cmd.action === 'close') ctx.closeStage();
    }),
  );

  // Status for the chip and the panel: twice a second, plus a coarse meter.
  releases.push(
    ctx.schedule(500, () => {
      const a = analysis;
      const state: BgaState = {
        running: true,
        scene: direction?.shot.scene ?? 'black',
        section: a?.section ?? 'silence',
        bpm: a && a.confidence > 0.2 ? Math.round(a.bpm) : 0,
        confidence: a ? Math.round(a.confidence * 100) / 100 : 0,
        meter: a ? meter(a.bands) : [],
        track: engine.track.cardWord,
        hidden: desktop?.hidden ?? false,
        monitor: ctx.monitor,
        collection: engine.collectionId,
      };
      ctx.emit('state', state);
    }),
  );

  const resize = (): void => {
    const dpr = view.devicePixelRatio || 1;
    const w = Math.round(target.clientWidth * dpr);
    const h = Math.round(target.clientHeight * dpr);
    renderer.resize(w, h, settings.scale);
    canvas.width = w;
    canvas.height = h;
    overlay.resize(w, h);
    sizeSpeakers();
  };
  view.addEventListener('resize', resize);
  resize();
  setSpeakers(collection);

  const frame = (): void => {
    if (disposed) return;
    raf = view.requestAnimationFrame(frame);
    const t = now();
    // Compile one scene or transition program per frame at start, so no cut ever waits on the GPU driver.
    pendingCompile.shift()?.();
    if (t - lastFrameAt > STALE_S) {
      // No audio frames (helper missing or stopped): drive the analysis with silence.
      onFrame({ t: t * 1000, rms: 0, silent: true, bands: SILENT });
      lastFrameAt = t;
    }
    const d = direction;
    const a = analysis;
    if (!d || !a) return;
    const idle = d.shot.scene === 'black' && flashes.since(t) > 1;
    const hidden = settings.windows && (desktop?.hidden ?? false);
    const minGap = idle || hidden ? 0.5 : settings.fps === 30 ? 1 / 31 : 0;
    if (t - lastRender < minGap) return;
    lastRender = t;
    if (renderer.isScaled(settings.scale) === false) resize();
    // The engine says what is on screen: the outgoing shot keeps running under a transition, a cut drops it.
    const tr = engine.transition(t);
    const shotStartedAt = engine.shotStartedAt;
    const flash = flashes.level(t);
    const shockLife = Math.max(0, 1 - (t - shockAt) / SHOCK_S);
    shock = [shock[0], shock[1], shockLife];
    const scene = failedScenes.has(d.shot.scene) ? 'black' : d.shot.scene;
    const windows = settings.windows
      ? packRects(desktop, MAX_WINDOWS)
      : packRects(null, MAX_WINDOWS);
    renderer.render({
      time: t,
      shotTime: t - shotStartedAt,
      scene,
      seed: d.shot.seed,
      variant: d.shot.variant,
      pace: d.shot.pace * settings.speed,
      bass: a.bass,
      mid: a.mid,
      high: a.high,
      level: a.level,
      kick: a.kick,
      snare: a.snare,
      hat: a.hat,
      beatPhase: a.beatPhase,
      energy: a.energy,
      bands: a.bands,
      punch: d.punch,
      flash: flash * settings.flashes,
      effects: {
        // Only on an idle shot: the renderer also drops it under a drawn transition.
        [SHOT_FX]: tr.from ? null : d.fx,
        [WINDOWS_EFFECT]: {
          on: settings.windows,
          windows: windows.data,
          count: windows.count,
          focused: windows.focused,
          shock,
          light: [0.5 + 0.35 * Math.sin(t * 0.07), 1.08],
          pixelRatio: view.devicePixelRatio || 1,
        } satisfies WindowsExtras,
      },
      from: tr.from ? shotLayer(tr.from.shot, t - tr.from.startedAt) : null,
      mix: tr.progress,
      transition: { kind: tr.kind, params: tr.params },
    });
    overlay.draw(d.shot, {
      level: a.level,
      bpm: a.confidence > 0.35 ? a.bpm : 0,
      kick: a.kick,
      time: t,
      shotTime: t - shotStartedAt,
      flash: flash * settings.flashes,
    });
    // A drop (the music enters a drive) smears the speaker layer outward for a moment.
    if (a.section === 'drive' && lastSection !== '' && lastSection !== 'drive') warpAt = t;
    lastSection = a.section;
    if (speakers && speakersOn) {
      // Right after the render: the LCD thumbnails the GL canvas, whose buffer is not kept.
      speakers.draw({
        kick: a.kick,
        beat: a.beat,
        beatPhase: a.beatPhase,
        energy: a.energy,
        section: a.section,
        time: t,
        warp: Math.max(0, 1 - (t - warpAt) / WARP_S) * settings.flashes,
      });
    }
  };
  raf = view.requestAnimationFrame(frame);

  return () => {
    disposed = true;
    view.cancelAnimationFrame(raf);
    view.removeEventListener('resize', resize);
    for (const release of releases) release();
    ctx.emit('state', { running: false, monitor: ctx.monitor } satisfies Partial<BgaState>);
    renderer.dispose();
    canvas.remove();
    speakersCanvas?.remove();
    layer.remove();
  };
}

const SILENT: number[] = new Array<number>(48).fill(0);

/** Eight coarse bars (0..1) for the chip and panel meters. */
function meter(bands: Float32Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < 8; i++) {
    let s = 0;
    for (let j = i * 6; j < i * 6 + 6; j++) s += bands[j] ?? 0;
    out.push(Math.round((s / 6) * 100) / 100);
  }
  return out;
}
