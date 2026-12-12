// The director: the editing grammar of the reference BGA, applied live. Pure: analysis frames and desktop
// events in, the current shot (scene, variant, text) and per-frame accents out.
//
// What the reference does, and so what this does:
// - A track opens on black, then a slow shot, then numbered title cards ("Word:1", "Word:2").
// - Ordinary shots hold for bars, with in-shot framing accents in the drive and occasional white flashes.
//   Structural changes and explicit commands can still cut abruptly.
// - A breakdown opens on a white card with one word spelled out ("I n s a n i t y"), then long holds.
// - Cuts land on the beat grid when the tempo is trusted, on strong onsets otherwise.
// - When the music stops after a while, an end card, then black.
import type { Analysis, Section } from './audio';
import {
  caption,
  cardStanza,
  hash,
  hudLine,
  hudReading,
  pick,
  prng,
  spaced,
  subtitleStanza,
  trackText,
  ULTRAMARINE_VOICE,
  type TrackText,
  type Voice,
} from '../content/theme';

import { DEFAULT_COLLECTION, type Collection } from '../content/collections';
import { DEFAULT_EDITING, type Choice, type Editing } from '../content/editing';
import { PROFILES, sceneOf, type SceneId } from '../content/scenes';
import {
  CUT,
  inSeconds,
  resolveSpec,
  type Tempo,
  type Transition,
  type TransitionSpec,
} from '../content/transitions';

/**
 * Text of a shot. `typed` makes it write itself in; without it the text cuts in whole with the shot, as
 * most text does in the reference. Only machine-like text types, and the break word fades in.
 */
export type TextCue = (
  | { kind: 'card'; word: string; index: string; lines: readonly string[]; align: 'right' | 'left' }
  | { kind: 'subtitle'; lines: readonly string[] }
  | { kind: 'word'; text: string }
  | { kind: 'ghost'; text: string }
  | { kind: 'hud'; text: string }
  | { kind: 'end'; text: string }
  /** A small "Word:N" index over the footage, bottom right. */
  | { kind: 'mini'; word: string; index: string }
  /** A word set vertically, one letter under the other (the lattice tower's painted lettering). */
  | { kind: 'vertical'; text: string }
  /**
   * A centred one-line caption in pixel lettering: `small` at the foot of the frame, `big` across it. `stutter`
   * keeps repeating the last letter once the text is written (the break word of the Backrooms collection).
   */
  | { kind: 'caption'; text: string; size: 'small' | 'big'; stutter?: boolean }
  /** A camcorder's on-screen display: mode, tape speed, a date and a clock running from `clock` (s of the day). */
  | { kind: 'osd'; mode: 'PLAY' | 'REC'; date: string; clock: number }
) & { typed?: boolean };

export interface Shot {
  serial: number;
  scene: SceneId;
  /** 0..3: camera / layout variant inside the scene. */
  variant: number;
  /** 0..1: per-shot randomness for the shader. */
  seed: number;
  /** How long the shot is expected to last (s); Infinity when unknown. Typed text must fit in it. */
  duration: number;
  /** Analysis time (s) when the shot started. */
  start: number;
  /** Camera speed for the section (calm 0.35 … drive 1.25). */
  pace: number;
  text: TextCue | null;
  /** More text of the same shot, drawn after `text` (each preset decides its own). */
  extras: readonly TextCue[];
}

/**
 * A mid-shot post effect: it starts and ends inside one shot, never during a transition. `amount` is its
 * envelope 0..1 (the host draws nothing at 0); `variant` picks the layout and `seed` the detail.
 */
export interface ShotFx {
  /** Mirrored tiled kaleidoscope (variant 0..2: 2×1, 2×2, 4×2), RGB-split glitch with displaced bands,
   * echo of fading offset copies (0..3: direction and zoom), radial symmetry (0..1: 6 or 8 segments). */
  kind: 'kaleido' | 'glitch' | 'echo' | 'radial';
  amount: number;
  variant: number;
  seed: number;
}

export interface Direction {
  shot: Shot;
  /** True on the frame a new shot starts. */
  cut: boolean;
  /** How the shot that just started comes in (only meaningful when `cut`). */
  transition: Transition;
  /**
   * Editing energy 0..1: the music's intensity, held low during a respite. It sets shot length, camera
   * speed, flashes and zoom punches.
   */
  energy: number;
  /** 1 on a white flash frame (the renderer holds it ~2 frames and decays it). */
  flash: number;
  /** A zoom "punch" on accents, 0..1. */
  punch: number;
  /** The mid-shot effect playing on this frame, if any. Always null on a cut frame. */
  fx: ShotFx | null;
}

export type DirectorEvent =
  | { type: 'workspace'; name: string }
  | { type: 'focus'; process: string }
  | { type: 'window' }
  | { type: 'next' }
  | { type: 'flash' }
  | { type: 'lock'; scene: SceneId | null }
  | { type: 'desk'; workspace: string; windows: number };

/** Intensity-seconds above 0.5 the editor sustains before it takes a respite (about a minute of drive). */
export const FATIGUE_LIMIT = 26;
/** Length of a respite, in bars (seconds without a trusted tempo). */
export const RESPITE_BARS = 8;
const RESPITE_SECONDS = 11;
/** Below this editing energy shots hold at least CALM_MIN_S..CALM_MAX_S seconds and dissolve. */
const CALM_ENERGY = 0.4;
const CALM_MIN_S = 6;
const CALM_MAX_S = 14;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * Ordinary shot length in beats: 4–32 beats in powers of two, with a little variation.
 */
export function shotBeats(energy: number, random: () => number): number {
  const e = Math.min(Math.max(energy, 0), 1);
  let octave = Math.round(2 + 3 * (1 - e) ** 1.25);
  const r = random();
  if (r < 0.22) octave -= 1;
  else if (r > 0.85) octave += 1;
  octave = Math.min(Math.max(octave, 2), 5);
  return 2 ** octave;
}

/** A rising boundary at an editing energy in this range (a mid-energy lift) comes in on a glitch. */
const GLITCH_MIN = 0.4;
const GLITCH_MAX = 0.6;

const GRID_CONFIDENCE = 0.35;

/** A linear transition with no params and a length in beats. */
const spec = (kind: string, beats: number, min: number, max: number): TransitionSpec => ({
  kind,
  beats,
  min,
  max,
  easing: 'linear',
  params: {},
});

/** A grammar choice as a spec; `extra` whole beats are added to its length (a span drawn by the caller). */
const specOf = (c: Choice, extra = 0): TransitionSpec =>
  spec(c.kind, c.beats + extra, c.min, c.max);

const tempoOf = (a: Analysis): Tempo => ({ bpm: a.bpm, trusted: a.confidence >= GRID_CONFIDENCE });

/**
 * How a new part comes in: a rising one at mid energy takes the grammar's `rise` (a glitch by default) or a cut,
 * a falling one the first allowed `fall` option (Grid, then a dissolve by default). `idle`: no sequence is queued.
 */
export function boundaryTransition(
  a: Analysis,
  e: number,
  idle = true,
  avoid?: string,
  editing: Editing = DEFAULT_EDITING,
): Transition {
  if (a.trend >= 0 && e >= GLITCH_MIN && e <= GLITCH_MAX)
    return avoid === editing.rise.kind ? CUT : resolveSpec(specOf(editing.rise), tempoOf(a));
  if (a.trend >= 0 || e > 0.6) return CUT;
  // Never the same kind twice in a row: the options take turns, and with nothing to rotate to it is a cut.
  const choice = editing.fall.find(
    (c) => c.kind !== avoid && (c.minEnergy === undefined || e >= c.minEnergy) && (!c.idle || idle),
  );
  return choice ? resolveSpec(specOf(choice), tempoOf(a)) : CUT;
}

/** Shot effects: the first this long into a shot, and no sooner than a rest after the last one. */
const FX_MIN_AGE = 1;
const FX_TRANSITION_GAP = 0.25;
const FX_MIN_ENERGY = 0.45;
const FX_GLITCH_ENERGY = 0.65;
const FX_HIT = 0.7;
const FX_REST_MIN = 5;
const FX_REST_SPAN = 7;
const FX_ROLL_EVERY = 0.4;
const FX_ROLL_CHANCE = 0.12;
const FX_GLITCH_CHANCE = 0.06;
const FX_ATTACK = 0.3;
const FX_RELEASE = 0.4;

type FxKind = ShotFx['kind'];
/** Mirror effects only fade in and hold: their shot leaves on a hard cut, never fading back. */
const HOLDS = (kind: FxKind | undefined): boolean => kind === 'kaleido' || kind === 'radial';
const FX_LAYOUTS: Record<FxKind, number> = { kaleido: 3, glitch: 4, echo: 4, radial: 2 };
/** How long each kind lasts (s): a base and a random span. Glitch is a few frames. */
const FX_LENGTH: Record<FxKind, [number, number]> = {
  kaleido: [2.5, 2.5],
  glitch: [0.12, 0.1],
  echo: [1.5, 1.5],
  radial: [3, 3],
};

interface ActiveFx {
  kind: FxKind;
  start: number;
  length: number;
  variant: number;
  seed: number;
}

interface Step {
  scene: SceneId;
  beats: number;
  text?: () => TextCue | null;
  /** How this step comes in (default: a cut). */
  transition?: Transition;
  /** A fixed framing and seed (a loop's repeated shots); drawn at random otherwise. */
  variant?: number;
  seed?: number;
}

export class Director {
  private random: () => number;
  private text: TrackText = trackText(undefined, undefined);
  private shot: Shot;
  private serial = 0;
  private shotBeats = 0;
  private shotLength = 8;
  private shotSeconds = 4;
  private cardCount = 0;
  private cardAlign: 'right' | 'left' = 'right';
  private subtitle: readonly string[] = [];
  private subtitleUntilBeat = 0;
  private history: SceneId[] = [];
  private queue: Step[] = [];
  private ordinary = false;
  /** Choices of the editing layer on top of the shots (transition rotation, shot effects): its own stream, so
   * they never shift the scenes and variants a seed produces. */
  private aux: () => number;
  private lastKind: string | null = null;
  private phraseChanges = 0;
  private fx: ActiveFx | null = null;
  private fxLast: FxKind | null = null;
  private fxRestUntil = 0;
  private fxNextRoll = 0;
  private transitionUntil = -Infinity;
  private lastSection: Section = 'silence';
  private playedSince = -1;
  private process: string | undefined;
  private desk: { workspace: string; windows: number } | null = null;
  private last: Analysis | null = null;
  private hudTurn = 0;
  private locked: SceneId | null = null;
  private pending: DirectorEvent[] = [];
  private punch = 0;
  private punchTarget = 0;
  private energy = 0;
  private fatigue = 0;
  private respiteUntil = -Infinity;
  private respiting = false;
  private boundaryPending = false;
  private transition: Transition = CUT;
  /** A priority event (a lock) lets the next cut through a transition. */
  private priority = false;
  /** No loop starts before this (analysis time, s). */
  private loopRestUntil = 0;

  constructor(
    seed = 1,
    private collection: Collection = DEFAULT_COLLECTION,
  ) {
    this.random = prng(seed);
    this.aux = prng(hash(`aux|${seed}`));
    this.shot = this.make('black', 0, null);
  }

  /** A new track: reseed from its name, restart the card count and play the opening sequence. */
  setTrack(title: string | undefined, artist: string | undefined): void {
    this.text = trackText(title, artist);
    this.random = prng(hash(`${title ?? ''}|${artist ?? ''}`));
    this.aux = prng(hash(`aux|${title ?? ''}|${artist ?? ''}`));
    this.cardCount = 0;
    this.subtitle = subtitleStanza(this.random, this.voice);
    this.queue = this.opening();
  }

  /**
   * Switches the collection: the next pick comes from its pool, in its voice. A lock is dropped (the locked scene
   * may not be in the new pool). The shot on screen stays until its cut; send `next` to cut at once.
   */
  setCollection(collection: Collection): void {
    this.collection = collection;
    this.locked = null;
    this.history = [];
    this.subtitleUntilBeat = 0;
  }

  get collectionId(): string {
    return this.collection.id;
  }

  private get editing(): Editing {
    return this.collection.editing ?? DEFAULT_EDITING;
  }

  private get calmHold(): readonly [number, number] {
    return this.editing.calmHold ?? [CALM_MIN_S, CALM_MAX_S];
  }

  private get voice(): Voice {
    return this.collection.voice ?? ULTRAMARINE_VOICE;
  }

  get track(): TrackText {
    return this.text;
  }

  event(e: DirectorEvent): void {
    if (e.type === 'focus') this.process = e.process;
    else if (e.type === 'desk') this.desk = { workspace: e.workspace, windows: e.windows };
    else if (e.type === 'lock') {
      this.locked = e.scene;
      // A lock is a priority event: the next cut is not held back by a transition.
      if (e.scene) this.priority = true;
    } else this.pending.push(e);
  }

  /**
   * One analysis frame in. `busy` is the Guard: true while the previous shot is still transitioning out, when
   * rhythm cuts wait (they land on the first grid point after it is false). Priority events never wait: a
   * user `next`, a workspace change, entering silence or drive cut at once, and a `lock` lets the next cut through.
   */
  update(a: Analysis, busy = false): Direction {
    this.last = a;
    let cut = false;
    let flash = 0;
    const grid = a.confidence >= GRID_CONFIDENCE && a.bpm > 0;

    if (a.beat) this.shotBeats += 1;
    else if (a.eighth && !this.ordinary) this.shotBeats += 0.5;

    // Desktop events and panel commands interrupt whatever is playing.
    for (const e of this.pending.splice(0)) {
      if (e.type === 'workspace') {
        this.queue.unshift({ scene: 'title', beats: 2, text: () => this.card(e.name) });
        flash = 1;
        cut = this.next(a) || cut;
      } else if (e.type === 'next') {
        cut = this.next(a) || cut;
      } else if (e.type === 'flash' || e.type === 'window') {
        flash = 1;
      }
    }

    const section = a.section;
    this.updateEnergy(a, grid);
    const e = this.energy;
    if (section !== this.lastSection) {
      const from = this.lastSection;
      this.lastSection = section;
      if (section === 'silence') {
        const fade = inSeconds(this.editing.fade, 1.5);
        if (this.playedSince >= 0 && a.time - this.playedSince > 20) {
          this.queue = [
            {
              scene: 'endcard',
              beats: 6,
              text: () => ({ kind: 'end', text: this.text.end }),
              transition: fade,
            },
            { scene: 'black', beats: 0, transition: fade },
          ];
        } else this.queue = [{ scene: 'black', beats: 0, transition: fade }];
        this.playedSince = -1;
        cut = this.next(a) || cut;
      } else {
        if (from === 'silence') {
          this.playedSince = a.time;
          if (this.queue.length === 0) this.queue = this.opening();
          cut = this.cutOrWait(a, busy) || cut;
        } else if (section === 'break') {
          this.queue = [
            ...this.breakLines(a),
            { scene: this.breakdown, beats: 8, text: () => this.breakText() },
          ];
          cut = this.cutOrWait(a, busy) || cut;
        } else if (section === 'drive' && from !== 'drive' && !this.respiting) {
          flash = 1;
          // A loud part begins: where the grammar has a loop, it opens on one.
          this.startLoop(a, Math.max(e, this.editing.loop?.minEnergy ?? 1), 'part');
          cut = this.next(a) || cut;
        }
      }
    }

    if (a.boundary) this.boundaryPending = true;

    // In silence only a queued sequence (end card → black) keeps cutting. The Guard: rhythm cuts wait while a
    // transition runs (unless a priority event is pending).
    const guarded = busy && !this.priority;
    if (!cut && !guarded && (section !== 'silence' || this.queue.length > 0)) {
      const age = a.time - this.shot.start;
      const due = grid ? this.shotBeats >= this.shotLength : age >= this.shotSeconds;
      const overdue = grid
        ? this.shotBeats >= this.shotLength * 1.5
        : age >= this.shotSeconds * 1.5;
      const bar = Math.floor(a.beatIndex / 4);
      // Where a cut may land: anywhere on the grid when it is loud, on downbeats in between, on the first
      // downbeat of a two-bar phrase when it is calm (unless the shot overstays).
      const onGrid = !grid
        ? true
        : e >= 0.6
          ? a.beat
          : e >= 0.3 || overdue
            ? a.beat && a.beatInBar === 0
            : a.beat && a.beatInBar === 0 && bar % 2 === 0;
      // A new part of the song cuts on its first downbeat, with a softer arrival when falling.
      const boundaryCut =
        this.boundaryPending && (!grid || (a.beat && a.beatInBar === 0)) && age > 1;
      // Without a grid, a strong onset may cut a little early when it is loud.
      const early =
        !grid &&
        this.ordinary &&
        this.queue.length === 0 &&
        e > 0.6 &&
        a.accent > 0.75 &&
        age >= Math.max(2.4, this.shotSeconds * 0.75);
      if (boundaryCut) {
        this.boundaryPending = false;
        // A glitch replaces a cut, so the flash a cut carries is not fired for it (intended).
        this.transition = boundaryTransition(
          a,
          e,
          this.queue.length === 0,
          this.lastKind ?? undefined,
          this.editing,
        );
        if (this.transition.kind === 'cut' && e > 0.5) flash = 1;
        if (this.transition.kind === 'cut' && a.trend >= 0) this.startLoop(a, e, 'part');
        cut = this.next(a, this.transition);
      } else if ((due && onGrid) || early) {
        const phrase = grid && a.beat && a.beatInBar === 0 && bar % 2 === 0;
        // A loop opens on a hard cut; otherwise the grammar picks the transition.
        this.transition =
          phrase && this.startLoop(a, e, 'phrase') ? CUT : this.transitionFor(a, e, phrase);
        cut = this.next(a, this.transition);
        // Accented downbeats of a loud passage open on a white frame, like the reference's flashes.
        const loud = smooth(0.6, 0.9, e);
        if (this.transition.kind === 'cut') {
          if (a.beatInBar === 0 && this.random() < 0.6 * loud) flash = 1;
          else if (a.kick > 0.6 && this.random() < 0.15 * loud) flash = 1;
        }
      }
    }
    if (
      e > 0.7 &&
      a.eighth &&
      a.accent > 0.7 &&
      !cut &&
      this.random() < 0.12 * smooth(0.7, 0.95, e)
    )
      flash = 1;

    if (cut) this.priority = false;
    const fx = this.updateFx(a, e, cut, busy, grid);

    // Accented eighths and kicks reframe the current shot, independent of the cut scheduler and Guard.
    // A decaying target with a separate attack avoids snapping even on a one-frame hit.
    if (cut) this.punchTarget = this.punch = 0;
    else {
      const hit = a.eighth || !grid ? a.accent : 0;
      const camera = this.ordinary ? Math.max(a.kick, hit) * smooth(0.45, 0.85, e) : 0;
      this.punchTarget = Math.max(this.punchTarget * Math.exp(-a.dt / 0.15), camera);
      this.punch += (this.punchTarget - this.punch) * (1 - Math.exp(-a.dt / 0.065));
    }
    return {
      shot: this.shot,
      cut,
      flash,
      punch: this.punch,
      fx,
      transition: cut ? this.transition : CUT,
      energy: e,
    };
  }

  /**
   * The loop (collections whose grammar has one). At the start of a loud part (`part`), or by chance on a phrase
   * start inside one (`phrase`), with nothing queued, no lock and the rest over: queue `shots` different shots of
   * one beat each and their exact repeats (same scene, framing and seed, so each replays from its start) for
   * `cycles` cycles in all, then a run of `run` different one-beat shots. True when it queued one.
   */
  private startLoop(a: Analysis, e: number, why: 'part' | 'phrase'): boolean {
    const loop = this.editing.loop;
    if (!loop || this.queue.length > 0 || this.locked) return false;
    if (a.confidence < GRID_CONFIDENCE || !(a.bpm > 0)) return false;
    if (e < loop.minEnergy || a.time < this.loopRestUntil) return false;
    if (why === 'phrase' && this.aux() >= loop.chance) return false;
    const saved = this.history;
    const pick = (): Step => {
      const scene = this.choose(e, a.brightness);
      // Distinct shots: each pick counts as recent for the next one.
      this.history = [scene, ...this.history].slice(0, 3);
      return {
        scene,
        beats: 1,
        text: () => null,
        variant: Math.floor(this.random() * 4),
        seed: this.random(),
      };
    };
    const cycle = Array.from({ length: loop.shots }, pick);
    const run = Array.from({ length: loop.run }, pick);
    this.history = saved;
    this.queue = [...Array.from({ length: loop.cycles }, () => cycle).flat(), ...run];
    this.loopRestUntil = a.time + (this.queue.length * 60) / a.bpm + loop.rest;
    return true;
  }

  /**
   * Editing energy: the music's intensity, except during a respite. Sustained intensity builds fatigue;
   * past FATIGUE_LIMIT the next phrase downbeat (every 4 bars) starts a respite of RESPITE_BARS, held calm
   * whatever the music does, like an editor giving the eye a rest. Calm music lets the fatigue recover.
   */
  private updateEnergy(a: Analysis, grid: boolean): void {
    const i = a.intensity;
    if (this.respiting && a.time >= this.respiteUntil) {
      this.respiting = false;
      this.fatigue = 0;
      // Coming back from a respite is a hard cut on the next downbeat.
      this.boundaryPending = i > 0.5;
    }
    if (!this.respiting) {
      if (i > 0.5) this.fatigue += a.dt * (i - 0.5);
      else if (i < 0.4) this.fatigue = Math.max(0, this.fatigue - a.dt * 0.5);
      const phrase = grid
        ? a.beat && a.beatInBar === 0 && Math.floor(a.beatIndex / 4) % 4 === 0
        : true;
      if (this.fatigue > FATIGUE_LIMIT && phrase && a.section !== 'silence' && i > 0.5) {
        this.respiting = true;
        this.respiteUntil = a.time + (grid ? (RESPITE_BARS * 4 * 60) / a.bpm : RESPITE_SECONDS);
        this.boundaryPending = false;
        this.queue =
          this.queue.length > 0
            ? this.queue
            : [
                {
                  scene: this.choose(0.15, a.brightness),
                  beats: RESPITE_BARS * 2,
                  transition: resolveSpec(specOf(this.editing.respite), tempoOf(a)),
                },
              ];
        this.shotLength = 0; // due now
      }
    }
    this.energy = this.respiting ? Math.min(i, 0.22) : i;
  }

  /**
   * How the next regular shot comes in. Never the same non-cut kind twice in a row. Grid only on phrase starts,
   * on every third of them (the others take Mosaic and dissolve in turn); queued steps keep their own rules.
   */
  private transitionFor(a: Analysis, e: number, phrase: boolean): Transition {
    const g = this.editing;
    const calm = e < 0.3;
    // Drawn even when the calm length is not used, so the shots of a seed stay as they were.
    const draw = this.random();
    if (calm || (this.queue.length === 0 && e >= 0.4 && e < 0.6)) {
      if (phrase) this.phraseChanges += 1;
      // Some grammars cut hard on part of these changes (drawn from the editing stream).
      if (g.hard !== undefined && this.aux() < g.hard) return CUT;
      const turn = calm ? g.calm : g.mid;
      // The phrase leader takes the length of the run's first choice.
      const lead =
        g.phrase && phrase && this.phraseChanges % g.phrase.every === 0 ? g.phrase : null;
      const order: Choice[] = lead ? [{ ...turn[0]!, kind: lead.kind }, ...turn] : [...turn];
      const choice = order.find((c) => c.kind !== this.lastKind) ?? order[0]!;
      return resolveSpec(specOf(choice, Math.floor(draw * (choice.span ?? 0))), tempoOf(a));
    }
    const soft = g.soft;
    if (soft && e < soft.below && this.lastKind !== soft.kind && this.random() < soft.chance)
      return resolveSpec(specOf(soft), tempoOf(a));
    return CUT;
  }

  /**
   * The mid-shot effect of this frame. It starts only inside an ordinary shot, well after the previous
   * transition ended (and never while the Guard is busy), when the energy allows it and the last effect has
   * rested; it is planned to end before the shot's own end, and a cut clears it. Never the same kind twice.
   */
  private updateFx(
    a: Analysis,
    e: number,
    cut: boolean,
    busy: boolean,
    grid: boolean,
  ): ShotFx | null {
    if (cut) {
      if (this.fx) {
        this.fxLast = this.fx.kind;
        this.fxRestUntil = a.time + FX_REST_MIN + FX_REST_SPAN * this.aux();
      }
      this.fx = null;
      this.transitionUntil = a.time + this.transition.seconds + FX_TRANSITION_GAP;
      return null;
    }
    let fx = this.fx;
    if (fx && !HOLDS(fx.kind) && (this.boundaryPending || this.priority)) {
      // A cut is coming: wrap up quickly, inside the shot.
      fx.length = Math.min(fx.length, a.time - fx.start + 0.3);
    }
    if (!fx) {
      const age = a.time - this.shot.start;
      if (
        busy ||
        !this.ordinary ||
        this.boundaryPending ||
        this.priority ||
        a.section === 'silence' ||
        a.time < this.transitionUntil ||
        age < FX_MIN_AGE ||
        a.time < this.fxRestUntil
      )
        return null;
      const hit = Math.max(a.accent, a.kick);
      const loud = e >= FX_GLITCH_ENERGY && hit > FX_HIT;
      let kind: FxKind | null = null;
      if (loud && this.fxLast !== 'glitch' && this.aux() < FX_GLITCH_CHANCE) kind = 'glitch';
      else if (e >= FX_MIN_ENERGY && a.time >= this.fxNextRoll) {
        this.fxNextRoll = a.time + FX_ROLL_EVERY;
        if (this.aux() < FX_ROLL_CHANCE) {
          const options = (['kaleido', 'echo', 'radial'] as const).filter((k) => k !== this.fxLast);
          kind = options[Math.floor(this.aux() * options.length)] ?? null;
        }
      }
      if (!kind) return null;
      const [base, span] = FX_LENGTH[kind];
      const wanted = base + span * this.aux();
      // Without a grid a loud shot may be cut early (see `early`): plan for 70% of its length.
      const end = this.shot.start + this.shot.duration * (grid ? 1 : 0.7);
      const length = Math.min(wanted, end - a.time - 0.5);
      if (length < (kind === 'glitch' ? 0.1 : 1.2)) return null;
      fx = this.fx = {
        kind,
        start: a.time,
        // Mirror effects only fade in and hold: a hard cut ends them with their shot.
        length: HOLDS(kind) ? Infinity : length,
        variant: Math.floor(this.aux() * FX_LAYOUTS[kind]),
        seed: this.aux(),
      };
    }
    const age = a.time - fx.start + a.dt;
    if (age >= fx.length) {
      this.fx = null;
      this.fxLast = fx.kind;
      this.fxRestUntil = a.time + FX_REST_MIN + FX_REST_SPAN * this.aux();
      return null;
    }
    const attack = fx.kind === 'glitch' ? 0.03 : FX_ATTACK;
    const release = fx.kind === 'glitch' ? 0.03 : FX_RELEASE;
    const amount = Math.min(1, age / attack, (fx.length - age) / release);
    return { kind: fx.kind, amount, variant: fx.variant, seed: fx.seed };
  }

  /**
   * A section change that starts a queued sequence: cut now, or, while a transition runs, make the shot due so
   * the sequence takes the next grid point after it ends.
   */
  private cutOrWait(a: Analysis, busy: boolean): boolean {
    if (!busy || this.priority) return this.next(a);
    this.shotLength = 0;
    this.shotSeconds = 0;
    return false;
  }

  /** Starts the next shot: the queued sequence first, else a pick for the section. */
  private next(a: Analysis, transition?: Transition): boolean {
    const section = a.section;
    // A scene locked from the panel wins over sequences, except the black of silence.
    if (this.locked && section !== 'silence') this.queue = [];
    const step = this.queue.shift();
    this.ordinary = !step && section !== 'silence';
    let scene: SceneId;
    let text: TextCue | null;
    let beats: number;
    const e = this.energy;
    const grid = a.confidence >= GRID_CONFIDENCE && a.bpm > 0;
    if (step) {
      scene = section === 'silence' && !step.text && step.scene !== 'black' ? 'black' : step.scene;
      text = step.text ? step.text() : this.textFor(scene, section);
      beats = step.beats > 0 ? step.beats : shotBeats(e, this.random);
      this.transition = step.transition ?? transition ?? CUT;
    } else {
      scene = section === 'silence' ? 'black' : this.choose(e, a.brightness);
      text = this.textFor(scene, section);
      beats = shotBeats(e, this.random);
      this.transition = transition ?? CUT;
    }
    // Calm shots hold for seconds, not beats: at 180 BPM sixteen beats are only five seconds.
    if (e < CALM_ENERGY && grid && !step) {
      const [lo, hi] = this.calmHold;
      const minSeconds = lo + (hi - lo) * ((CALM_ENERGY - e) / CALM_ENERGY);
      const bars = Math.ceil((minSeconds * a.bpm) / 60 / 4);
      beats = Math.max(beats, bars * 4);
    }
    // Camera speed follows the energy: a slow drift when calm, fast when it drives.
    const pace = 0.22 + 1.13 * e;
    this.shot = this.make(scene, a.time, text, pace, step ? [] : this.extrasFor(scene, section));
    if (step?.variant !== undefined) this.shot.variant = step.variant;
    if (step?.seed !== undefined) this.shot.seed = step.seed;
    // A mirror effect never fades back to the plain image: its shot leaves on a hard cut.
    if (HOLDS(this.fx?.kind)) this.transition = CUT;
    if (this.transition.kind !== 'cut') this.lastKind = this.transition.kind;
    this.shotBeats = 0;
    this.shotLength = beats;
    const calmSeconds =
      e < CALM_ENERGY
        ? this.calmHold[0] +
          (this.calmHold[1] - this.calmHold[0]) * ((CALM_ENERGY - e) / CALM_ENERGY)
        : 0;
    this.shotSeconds = Math.max(
      this.ordinary ? 2.4 : 0,
      calmSeconds,
      (0.6 + 9.4 * (1 - e) ** 1.6) * (0.7 + this.random() * 0.6),
    );
    this.history = [scene, ...this.history].slice(0, 3);

    if (a.beatIndex >= this.subtitleUntilBeat) {
      this.subtitle = subtitleStanza(this.random, this.voice);
      this.subtitleUntilBeat = a.beatIndex + 32;
    }
    this.shot.duration = grid ? (this.shotLength * 60) / a.bpm : this.shotSeconds;
    return true;
  }

  /**
   * Picks the scene whose mood (energy, brightness) is closest to the music's: a Gaussian weight on each
   * distance, never the same scene twice in a row, the two before that less likely.
   */
  private choose(energy: number, brightness: number): SceneId {
    if (this.locked) return this.locked;
    let total = 0;
    const options: [SceneId, number][] = [];
    for (const scene of this.collection.scenes) {
      const p = PROFILES[scene];
      const de = (p.energy - energy) / 0.22;
      const db = (p.bright - brightness) / 0.45;
      const recent = this.history.indexOf(scene);
      const w =
        Math.exp(-(de * de + db * db) / 2) *
        (sceneOf(scene).selectionWeight ?? 1) *
        (recent === 0 ? 0 : recent > 0 ? 0.35 : 1);
      if (w > 1e-4) {
        options.push([scene, w]);
        total += w;
      }
    }
    let r = this.random() * total;
    for (const [scene, w] of options) {
      r -= w;
      if (r <= 0) return scene;
    }
    return options[options.length - 1]?.[0] ?? this.collection.scenes[0] ?? 'black';
  }

  /**
   * The main text of each preset. Every scene has its own: cards, the spelled word, ghost lettering, the
   * HUD line with corner markers, vertical lettering, or the three-line subtitle. Some are drawn by chance
   * so the same scene does not always say the same thing.
   */
  private textFor(scene: SceneId, section: Section): TextCue | null {
    const loud = section === 'drive' || section === 'build';
    switch (scene) {
      case 'title':
        return this.card();
      case 'whiteout':
        return this.wordCue(this.text.breakWord, true);
      case 'crt':
        // Artist or title, as the big dim lettering cut by the frame.
        return { kind: 'ghost', text: this.random() < 0.5 ? this.text.ghost : this.text.cardWord };
      case 'smoke':
      case 'city':
        return { kind: 'hud', text: this.hudText(), typed: true };
      case 'truss':
        return { kind: 'vertical', text: this.text.cardWord.toUpperCase() };
      case 'rain':
        return this.wordCue(this.text.cardWord.toLowerCase());
      case 'circle':
        return this.random() < 0.6 ? this.mini() : null;
      case 'endcard':
        return { kind: 'end', text: this.text.end };
      case 'black':
        return null;
      default: {
        const d = sceneOf(scene);
        // Tape footage carries the camcorder display; caption scenes a line of the collection's voice.
        if (d.osd) return this.osd();
        if (d.caption)
          return this.random() < d.caption.chance
            ? {
                kind: 'caption',
                text: caption(this.random, this.voice),
                size: d.caption.size,
                typed: d.caption.typed,
              }
            : null;
        // mech, bloom, chess, gauge, streak, blade, shards: the three-line subtitle, more often when it is loud.
        if (sceneOf(scene).subtitle && this.random() < (loud ? 0.8 : 0.5)) {
          // Instrument shots type their subtitle; the others cut it in.
          return {
            kind: 'subtitle',
            lines: this.subtitle,
            typed: sceneOf(scene).subtitle === 'typed',
          };
        }
        return null;
      }
    }
  }

  /** A camcorder display for tape footage: mostly playback, sometimes recording, on a seeded 90s date and hour. */
  private osd(): TextCue {
    const months = [
      'JAN',
      'FEB',
      'MAR',
      'APR',
      'MAY',
      'JUN',
      'JUL',
      'AUG',
      'SEP',
      'OCT',
      'NOV',
      'DEC',
    ];
    const month = months[Math.floor(this.random() * 12)]!;
    const day = 1 + Math.floor(this.random() * 28);
    const year = 1989 + Math.floor(this.random() * 11);
    return {
      kind: 'osd',
      mode: this.random() < 0.3 ? 'REC' : 'PLAY',
      date: `${month}. ${String(day).padStart(2, '0')} ${String(year)}`,
      clock: Math.floor(this.random() * 86400),
    };
  }

  /** A word cue: letter-spaced by default; with a collection's own lettering, the plain words (they fly in). */
  private wordCue(text: string, typed?: boolean): TextCue {
    if (this.collection.style.text?.lettering) return { kind: 'word', text };
    return typed
      ? { kind: 'word', text: spaced(text), typed: true }
      : { kind: 'word', text: spaced(text) };
  }

  /** The chrome-lettering pair of flying words ("get" / "your"), from the voice; null without lettering. */
  private flyingPair(): TextCue | null {
    const pairs = this.voice.flying;
    if (!this.collection.style.text?.lettering || !pairs?.length) return null;
    return { kind: 'word', text: pick(pairs, this.random).join(' ') };
  }

  /** Second texts some presets carry over their main one. */
  private extrasFor(scene: SceneId, section: Section): TextCue[] {
    const loud = section === 'drive' || section === 'build';
    switch (scene) {
      case 'mech':
        return this.random() < 0.5 ? [this.mini()] : [];
      case 'bloom': {
        if (this.random() >= 0.5) return [];
        const pair = this.flyingPair();
        return [pair ?? this.wordCue(this.text.cardWord.toLowerCase())];
      }
      case 'crt':
      case 'rain':
        return this.random() < (loud ? 0.6 : 0.35)
          ? [{ kind: 'subtitle', lines: this.subtitle }]
          : [];
      case 'city':
        return this.random() < 0.4 ? [this.mini()] : [];
      default:
        return [];
    }
  }

  /** The HUD line, in the reference's "Label:VALUE-CODE" format, turning through what the stage knows. */
  private hudText(): string {
    const kinds = ['focus', 'tempo', 'section', 'desk'] as const;
    for (let tries = kinds.length; tries > 0; tries--) {
      const kind = kinds[this.hudTurn % kinds.length]!;
      this.hudTurn += 1;
      const text = hudReading(kind, {
        process: this.process,
        code: this.text.code,
        bpm: this.last?.bpm ?? 0,
        confidence: this.last?.confidence ?? 0,
        section: this.last?.section ?? 'calm',
        bar: Math.floor((this.last?.beatIndex ?? 0) / 4) + 1,
        desk: this.desk,
      });
      if (text) return text;
    }
    return hudLine(this.process, this.text.code);
  }

  private mini(): TextCue {
    this.cardCount += 1;
    return { kind: 'mini', word: this.text.cardWord, index: String(this.cardCount) };
  }

  private card(index?: string): TextCue {
    this.cardCount += 1;
    const align = this.cardAlign;
    this.cardAlign = align === 'right' ? 'left' : 'right';
    return {
      kind: 'card',
      word: this.text.cardWord,
      index: index ?? String(this.cardCount),
      lines: cardStanza(this.random, this.voice),
      align,
    };
  }

  /** The grammar's lyric lines on black before a breakdown scene (none by default). */
  private breakLines(a: Analysis): Step[] {
    const n = this.editing.breakLines ?? 0;
    const dip = resolveSpec(spec('dip', 1, 0.33, 0.6), tempoOf(a));
    return Array.from({ length: n }, (_, i) => ({
      scene: 'black' as const,
      // Due after two beats; in a calm break that lands on the next downbeat, about a bar a line.
      beats: 2,
      text: (): TextCue => ({
        kind: 'caption',
        text: caption(this.random, this.voice),
        size: 'small',
        typed: true,
      }),
      // The first line comes out of the shot before it on a long fade through black.
      transition: i === 0 ? resolveSpec(spec('dip', 4, 1.2, 1.7), tempoOf(a)) : dip,
    }));
  }

  /** The scene a breakdown opens on: the collection's, the white word card by default. */
  private get breakdown(): SceneId {
    return this.collection.breakdown ?? 'whiteout';
  }

  /**
   * The break word: spelled out letter by letter on the white card; elsewhere a typed caption whose last letter
   * keeps repeating, as the Backrooms reference does with its lyric.
   */
  private breakText(): TextCue {
    return this.breakdown === 'whiteout'
      ? this.wordCue(this.text.breakWord, true)
      : { kind: 'caption', text: this.text.breakWord, size: 'small', typed: true, stutter: true };
  }

  private opening(): Step[] {
    const establishing = this.collection.opening ?? 'mech';
    return [
      { scene: 'black', beats: 3 },
      { scene: establishing, beats: 8, transition: inSeconds(this.editing.fade, 1.2) },
      { scene: 'title', beats: 4, text: () => this.card() },
      { scene: establishing, beats: 6 },
      { scene: 'title', beats: 4, text: () => this.card() },
    ];
  }

  private make(
    scene: SceneId,
    start: number,
    text: TextCue | null,
    pace = 0.35,
    extras: readonly TextCue[] = [],
  ): Shot {
    this.serial += 1;
    return {
      serial: this.serial,
      duration: Infinity,
      scene,
      variant: Math.floor(this.random() * 4),
      seed: this.random(),
      start,
      pace,
      text,
      extras,
    };
  }
}
