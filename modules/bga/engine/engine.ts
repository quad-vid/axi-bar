import type { Collection } from '../content/collections';
// The engine core: audio frames in, directions out. Pure and deterministic: the host gives it the seed and the
// time (each frame's `t`), so the same seed, the same frames and the same injected clock (or none, offline)
// always give the same shots.
import { Analyzer, type Analysis, type InputFrame } from './audio';
import { Director, type DirectorEvent, type Direction, type Shot } from './director';
import { CUT, isKnownKind, type Transition } from '../content/transitions';
import type { TrackText } from '../content/theme';
import { TransitionEngine, type TransitionView } from './transition-engine';

export interface EngineConfig {
  collection?: Collection;
  /** Seeds every random choice until a track reseeds it from its name. */
  seed: number;
  /** A director to use instead of the default one seeded with `seed` (for tests and custom editors). */
  director?: Director;
}

/** A shot on screen and when it started, on the transition clock. */
export interface ShotRef {
  shot: Shot;
  startedAt: number;
}

/**
 * The engine: feeds audio frames to the analyzer and the director, and owns the transition state of the shots.
 *
 * Which clock drives transition progress: the one the host passes with each frame (`push(frame, at)`) and to
 * `transition(at)`, in seconds. The host calls both with its render clock (stage: rAF time), because directions
 * arrive in audio-frame time but the screen moves in render time; a dissolve must last its seconds on screen,
 * and the outgoing shot keeps running on the same clock. Without `at`, the analysis clock (`frame.t`, monotonic,
 * the same for live and offline) is used, so the engine stays deterministic when nothing else is injected.
 */
export class Engine {
  private readonly analyzer = new Analyzer();
  private readonly director: Director;
  private readonly transitions = new TransitionEngine<ShotRef>();
  private last: Analysis | null = null;
  private current: ShotRef | null = null;
  private readonly warned = new Set<string>();
  /** Where the engine reports a transition kind it does not know (it plays a cut instead, once per kind). */
  warn: (message: string) => void = () => undefined;

  constructor(config: EngineConfig) {
    this.director = config.director ?? new Director(config.seed, config.collection);
  }

  /**
   * One audio frame, in time order. `at` is the transition clock (seconds, see the class comment); it defaults
   * to the analysis time. The Guard: while a transition runs the director holds rhythm cuts back.
   */
  push(frame: InputFrame, at?: number): Direction {
    const a = (this.last = this.analyzer.push(frame));
    const now = at ?? a.time;
    const d = this.director.update(a, this.transitions.busy(now));
    if (d.cut || this.current === null) {
      const next: ShotRef = { shot: d.shot, startedAt: now };
      if (this.current?.shot.serial !== d.shot.serial) {
        this.transitions.start(d.cut ? this.known(d.transition) : CUT, this.current, next, now);
        this.current = next;
      }
    }
    return d;
  }

  /** What to draw at `at`: the outgoing shot (while transitioning), the eased progress and the program kind. */
  transition(at: number): TransitionView<ShotRef> {
    return this.transitions.update(at);
  }

  /** When the shot on screen (the incoming one while transitioning) started, on the transition clock. */
  get shotStartedAt(): number {
    return this.current?.startedAt ?? 0;
  }

  /** An unknown kind is a cut (so it never holds the Guard), with one warning per kind. */
  private known(t: Transition): Transition {
    if (isKnownKind(t.kind)) return t;
    if (!this.warned.has(t.kind)) {
      this.warned.add(t.kind);
      this.warn(`bga: unknown transition "${t.kind}", cutting instead`);
    }
    return CUT;
  }

  event(e: DirectorEvent): void {
    this.director.event(e);
  }

  /** Switches the collection the director picks from (see `Director.setCollection`). */
  setCollection(collection: Collection): void {
    this.director.setCollection(collection);
  }

  /** The id of the collection the director picks from. */
  get collectionId(): string {
    return this.director.collectionId;
  }

  /** A new track: reseed the director from its name and forget the tempo. */
  setTrack(title: string | undefined, artist: string | undefined): void {
    this.director.setTrack(title, artist);
    this.analyzer.resetTempo();
  }

  get analysis(): Analysis | null {
    return this.last;
  }

  get track(): TrackText {
    return this.director.track;
  }
}
