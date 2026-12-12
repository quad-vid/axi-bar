// The GL programs of the transitions (GL backend). The engine core only knows a transition by its `kind` (see
// `transitions.ts`); the renderer resolves the kind here into a two-input pass (`uFrom`, `uTo`, `uProgress` + `uRes`,
// `uTime` and its own params as uniforms). `cut` has no pass at all.
import type { ParamDef } from '../content/scenes';
import {
  TRANSITION_CROSSFADE,
  TRANSITION_DIP,
  TRANSITION_STUTTER,
  TRANSITION_DISSOLVE,
  TRANSITION_GLITCH,
  TRANSITION_GRID,
  TRANSITION_MOSAIC,
} from '../shaders/shaders';
import { declareKind, isBuiltinKind, undeclareKind } from '../content/transitions';

export interface TransitionProgram {
  kind: string;
  /** GLSL ES 3.00 fragment source; null when there is no pass (a cut). */
  shader: string | null;
  /** Tunable uniforms, by uniform name. */
  params: Readonly<Record<string, ParamDef>>;
}

const programs = new Map<string, TransitionProgram>();

/** Adds a program (and declares its kind to the core); throws on a duplicate kind, a pass without `uFrom`/`uTo`/`uProgress` or a bad param. */
export function registerTransition(program: TransitionProgram): void {
  if (programs.has(program.kind)) throw new Error(`duplicate transition kind "${program.kind}"`);
  if (program.shader !== null) {
    for (const u of ['uFrom', 'uTo', 'uProgress']) {
      if (!program.shader.includes(u)) throw new Error(`transition "${program.kind}" lacks ${u}`);
    }
  }
  for (const [name, p] of Object.entries(program.params)) {
    if (!(p.min <= p.default && p.default <= p.max))
      throw new Error(`transition "${program.kind}" param ${name}: default outside min..max`);
  }
  programs.set(program.kind, program);
  declareKind(program.kind);
}

/** Removes a program registered with `registerTransition` (not a built-in one). */
export function unregisterTransition(kind: string): void {
  if (isBuiltinKind(kind))
    throw new Error(`transition "${kind}" is built in and cannot be removed`);
  programs.delete(kind);
  undeclareKind(kind);
}

/** The registered kinds, in registration order. */
export function transitionKinds(): string[] {
  return [...programs.keys()];
}

export function transitionProgram(kind: string): TransitionProgram | undefined {
  return programs.get(kind);
}

registerTransition({ kind: 'cut', shader: null, params: {} });
registerTransition({ kind: 'dissolve', shader: TRANSITION_DISSOLVE, params: {} });
registerTransition({ kind: 'mosaic', shader: TRANSITION_MOSAIC, params: {} });
registerTransition({ kind: 'grid', shader: TRANSITION_GRID, params: {} });
registerTransition({ kind: 'crossfade', shader: TRANSITION_CROSSFADE, params: {} });
registerTransition({
  kind: 'dip',
  shader: TRANSITION_DIP,
  params: {
    uTone: { type: 'float', min: 0, max: 1, default: 0, step: 1, label: 'Tone (0 black, 1 white)' },
  },
});
registerTransition({
  kind: 'stutter',
  shader: TRANSITION_STUTTER,
  params: {
    uRate: { type: 'float', min: 6, max: 60, default: 24, step: 1, label: 'Frames per second' },
  },
});
registerTransition({
  kind: 'glitch',
  shader: TRANSITION_GLITCH,
  params: {
    uSlices: { type: 'float', min: 4, max: 64, default: 18, step: 1, label: 'Slices' },
    uAmount: { type: 'float', min: 0, max: 0.5, default: 0.12, step: 0.01, label: 'Slide' },
  },
});
