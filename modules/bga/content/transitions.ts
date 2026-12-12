// Transitions in the engine core: the declarative spec (what an editor asks for), the resolved `Transition` the
// director emits and the engine plays, the easing applied to progress, beats → seconds, and the set of known kinds.
// No GL here: the programs a kind maps to live in `transition-programs.ts`.

export type EasingName = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'easeOutCubic';

const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

export const EASINGS: Record<EasingName, (x: number) => number> = {
  linear: (x) => x,
  easeIn: (x) => x * x,
  easeOut: (x) => x * (2 - x),
  easeInOut: (x) => x * x * (3 - 2 * x),
  easeOutCubic: (x) => 1 - (1 - x) ** 3,
};

/** Eases a 0..1 progress (clamped); `linear` returns it unchanged. */
export function ease(name: EasingName, x: number): number {
  return EASINGS[name](clamp01(x));
}

/** What is asked for: a duration in beats, clamped to `min..max` seconds, with an easing and program params. */
export interface TransitionSpec {
  /** Open string, resolved in the registry. */
  kind: string;
  beats: number;
  /** Seconds. */
  min: number;
  max: number;
  easing: EasingName;
  params: Readonly<Record<string, number>>;
}

/** A spec resolved against the tempo: the director's output, which the engine plays. A `TransitionSpec` is the declarative input. */
export interface Transition {
  kind: string;
  /** Length (s); 0 for a cut. */
  seconds: number;
  easing: EasingName;
  params: Readonly<Record<string, number>>;
}

export const CUT: Transition = { kind: 'cut', seconds: 0, easing: 'linear', params: {} };

export interface Tempo {
  bpm: number;
  /** Whether the beat grid can be trusted; without it a beat counts half a second. */
  trusted: boolean;
}

/** `beats` in seconds at the tempo (or 0.5 s a beat without a trusted one), clamped to `min..max`. */
export function beatsToSeconds(tempo: Tempo, beats: number, min: number, max: number): number {
  const period = tempo.trusted && tempo.bpm > 0 ? 60 / tempo.bpm : 0.5;
  return Math.min(Math.max(beats * period, min), max);
}

export function transitionSeconds(spec: TransitionSpec, tempo: Tempo): number {
  return beatsToSeconds(tempo, spec.beats, spec.min, spec.max);
}

/** A spec resolved against the tempo. */
export function resolveSpec(spec: TransitionSpec, tempo: Tempo): Transition {
  return {
    kind: spec.kind,
    seconds: transitionSeconds(spec, tempo),
    easing: spec.easing,
    params: spec.params,
  };
}

const BUILTIN_KINDS: readonly string[] = [
  'cut',
  'dissolve',
  'glitch',
  'mosaic',
  'grid',
  'crossfade',
  'dip',
  'stutter',
];
const kinds = new Set<string>(BUILTIN_KINDS);

/** Whether the engine knows this kind (the built-in ones plus whatever a backend declared). */
export const isKnownKind = (kind: string): boolean => kinds.has(kind);

export const isBuiltinKind = (kind: string): boolean => BUILTIN_KINDS.includes(kind);

/** Declares a kind so specs and directions may use it. The GL side registers its program for it. */
export function declareKind(kind: string): void {
  kinds.add(kind);
}

/** Forgets a kind declared with `declareKind` (never a built-in one). */
export function undeclareKind(kind: string): void {
  if (!isBuiltinKind(kind)) kinds.delete(kind);
}

/** Problems of a spec (empty when fine). An unknown kind is an error here; the engine plays it as a cut. */
export function validateSpec(spec: TransitionSpec): string[] {
  const errors: string[] = [];
  if (!isKnownKind(spec.kind)) errors.push(`unknown transition kind "${spec.kind}"`);
  if (!(spec.easing in EASINGS)) errors.push(`unknown easing "${spec.easing}"`);
  if (!(spec.beats >= 0)) errors.push('beats must be >= 0');
  if (!(spec.min >= 0 && spec.min <= spec.max)) errors.push('min must be within 0..max');
  return errors;
}

/** A linear transition of a fixed length in seconds, no params (a spec whose range is that one length). */
export const inSeconds = (kind: string, seconds: number): Transition =>
  resolveSpec(
    { kind, beats: 0, min: seconds, max: seconds, easing: 'linear', params: {} },
    { bpm: 0, trusted: false },
  );
