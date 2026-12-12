// The transition state machine: `idle` or `transitioning`, with an eased progress. Pure TypeScript with the time
// injected (seconds on whatever clock the caller keeps, the same one for `start`, `update` and `busy`), generic
// over what a shot is. It owns what used to be split between director, stage and renderer: which shot is on its
// way out, when it started and how far along it is.
import { CUT, ease, type Transition } from '../content/transitions';

export interface TransitionView<T> {
  state: 'idle' | 'transitioning';
  /** The outgoing shot while transitioning, else null. */
  from: T | null;
  /** Eased 0 (all `from`) .. 1 (all the incoming shot); 1 when idle. */
  progress: number;
  kind: string;
  params: Readonly<Record<string, number>>;
}

export class TransitionEngine<T> {
  private transition: Transition = CUT;
  private from: T | null = null;
  private to: T | null = null;
  private startedAt = 0;

  /**
   * Starts a transition into `to`. Interrupting one that is running snaps: the new one starts from the shot that
   * was coming in, whatever `from` the caller names. A cut (or no outgoing shot) leaves the engine idle.
   */
  start(transition: Transition, from: T | null, to: T, at: number): void {
    const outgoing = this.active(at) ? this.to : from;
    this.transition = transition;
    this.from = outgoing;
    this.to = to;
    this.startedAt = at;
    if (transition.kind === 'cut' || !(transition.seconds > 0) || outgoing === null) {
      this.from = null;
      this.transition = CUT;
    }
  }

  /** A pure query of time: asking never changes the state. */
  update(at: number): TransitionView<T> {
    if (!this.active(at))
      return { state: 'idle', from: null, progress: 1, kind: 'cut', params: {} };
    const raw = (at - this.startedAt) / this.transition.seconds;
    return {
      state: 'transitioning',
      from: this.from,
      progress: ease(this.transition.easing, raw),
      kind: this.transition.kind,
      params: this.transition.params,
    };
  }

  /** True while a transition is running at `at` (the Guard holds rhythm cuts until it is not). */
  busy(at: number): boolean {
    return this.active(at);
  }

  private active(at: number): boolean {
    return this.from !== null && at - this.startedAt < this.transition.seconds;
  }
}
