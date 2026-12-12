// The editing grammar of a collection (engine core): which transition each kind of change gets and how long it
// lasts, plus the loop device. The director applies it; a collection may bring its own. Lengths are in beats,
// clamped to seconds (`TransitionSpec`), so they follow the tempo.

/** One transition the grammar can pick: a kind and its length in beats, clamped to `min..max` seconds. */
export interface Choice {
  readonly kind: string;
  readonly beats: number;
  /** Adds 0..span-1 whole beats at random (0 or absent: none). */
  readonly span?: number;
  readonly min: number;
  readonly max: number;
}

/** A falling-boundary option, allowed only from `minEnergy` and, with `idle`, when no sequence is queued. */
export interface FallChoice extends Choice {
  readonly minEnergy?: number;
  readonly idle?: boolean;
}

/**
 * The loop: when a loud part begins (entering drive, or a rising boundary at `minEnergy` or more), the director
 * cuts `shots` different shots one beat each and replays that same cycle, identical (same scene, framing and seed,
 * restarted), for `cycles` cycles in all; then `run` beats of different shots, one beat each. Elsewhere in a loud
 * passage it may start one on a two-bar phrase start by `chance`. Never twice within `rest` seconds.
 */
export interface LoopRule {
  readonly shots: number;
  /** Times the cycle is played in all (the first included). */
  readonly cycles: number;
  /** Beats of different shots cut on every beat after the cycles (0: none). */
  readonly run: number;
  /** Lowest editing energy that loops. */
  readonly minEnergy: number;
  /** Chance per two-bar phrase start inside a loud part. */
  readonly chance: number;
  /** Seconds from the end of one loop to the start of the next. */
  readonly rest: number;
}

export interface Editing {
  /** Calm changes (energy below 0.3): rotated, never the same kind twice in a row. */
  readonly calm: readonly Choice[];
  /** Mid-energy changes (0.4 to below 0.6, nothing queued): rotated the same way. */
  readonly mid: readonly Choice[];
  /**
   * On every `every`-th phrase change of a calm or mid run, this kind leads the rotation, with the length of the
   * run's first choice.
   */
  readonly phrase?: { readonly kind: string; readonly every: number };
  /** Below `below` energy and outside the rotations, a soft change by `chance` (unless the last kind was this one). */
  readonly soft?: Choice & { readonly chance: number; readonly below: number };
  /** A rising song boundary at mid energy (0.4–0.6); a cut when the last kind was this one. */
  readonly rise: Choice;
  /** A falling song boundary (energy 0.6 or below): the first allowed option other than the last kind. */
  readonly fall: readonly FallChoice[];
  /** The kind of fades: into silence, into a track's establishing shot. */
  readonly fade: string;
  /** How a respite comes in. */
  readonly respite: Choice;
  /** Share (0..1) of calm and mid changes that are hard cuts instead of a rotation's transition. */
  readonly hard?: number;
  /**
   * A breakdown first shows this many lines of the voice, one at a time, typed on black and joined by dips through
   * black (about a bar each), before the collection's breakdown scene (0 or absent: straight to it).
   */
  readonly breakLines?: number;
  /** How long calm shots hold at least, from energy 0.4 down to 0 (seconds; default 6 to 14). */
  readonly calmHold?: readonly [number, number];
  readonly loop?: LoopRule;
}

/**
 * The ultramarine grammar: calm changes alternate dissolve and Mosaic, mid ones Mosaic and dissolve, Grid on every
 * third phrase change, a rising boundary glitches, a falling one takes Grid or a dissolve.
 */
export const DEFAULT_EDITING: Editing = {
  calm: [
    { kind: 'dissolve', beats: 2, span: 3, min: 1.2, max: 4 },
    { kind: 'mosaic', beats: 2, span: 3, min: 1.2, max: 4 },
  ],
  mid: [
    { kind: 'mosaic', beats: 2, min: 0.5, max: 1.25 },
    { kind: 'dissolve', beats: 2, min: 0.5, max: 1.25 },
  ],
  phrase: { kind: 'grid', every: 3 },
  soft: { kind: 'dissolve', beats: 1, min: 0.5, max: 1.5, chance: 0.3, below: 0.55 },
  rise: { kind: 'glitch', beats: 1, min: 0.25, max: 0.6 },
  fall: [
    { kind: 'grid', beats: 2, min: 1, max: 3, minEnergy: 0.4, idle: true },
    { kind: 'dissolve', beats: 2, min: 1, max: 3 },
  ],
  fade: 'dissolve',
  respite: { kind: 'dissolve', beats: 4, min: 1.5, max: 4 },
};

/** Throws an actionable error when a grammar is not usable. `known` tells whether a transition kind exists. */
export function validateEditing(where: string, e: Editing, known: (kind: string) => boolean): void {
  const all: Choice[] = [...e.calm, ...e.mid, e.rise, ...e.fall, e.respite];
  if (e.soft) all.push(e.soft);
  if (e.phrase && !known(e.phrase.kind))
    throw new Error(`${where}: unknown transition kind "${e.phrase.kind}"`);
  if (e.calm.length === 0 || e.mid.length === 0 || e.fall.length === 0)
    throw new Error(`${where}: calm, mid and fall need at least one choice each`);
  for (const c of all) {
    if (!known(c.kind)) throw new Error(`${where}: unknown transition kind "${c.kind}"`);
    if (!(c.beats >= 0) || !(c.min >= 0 && c.min <= c.max))
      throw new Error(`${where}: "${c.kind}" needs beats >= 0 and 0 <= min <= max`);
  }
  if (!known(e.fade)) throw new Error(`${where}: unknown fade kind "${e.fade}"`);
  const l = e.loop;
  if (
    l &&
    !(l.chance >= 0 && l.chance <= 1 && l.shots >= 2 && l.cycles >= 2 && l.run >= 0 && l.rest >= 0)
  )
    throw new Error(
      `${where}: a loop needs chance 0..1, at least 2 shots and 2 cycles, run >= 0 and rest >= 0`,
    );
  if (e.breakLines !== undefined && !(Number.isInteger(e.breakLines) && e.breakLines >= 0))
    throw new Error(`${where}: breakLines must be a whole number >= 0`);
  if (e.hard !== undefined && !(e.hard >= 0 && e.hard <= 1))
    throw new Error(`${where}: hard must be within 0..1`);
  const h = e.calmHold;
  if (h && !(h[0] > 0 && h[0] <= h[1])) throw new Error(`${where}: calmHold needs 0 < min <= max`);
}
