// The S3RL Classic collection's data (engine core: plain numbers and text, no GL, no clock, no global randomness).
// Reference: the recurring S3RL music-video edit (Tridactyl, Yeah Science), measured in
// the reference frames: side speakers, a dark blue/violet space background cut hard on the
// beat every 2–6 s with a slow push-in, a warp and one white flash on drops, chrome lettering.
import type { Editing } from './editing';
import { sceneOf, type SceneId } from './scenes';
import { hash, prng, type Lettering, type Palette, type TextTheme, type Voice } from './theme';

/**
 * The background pool, reused from the default and Backrooms collections (no new shaders). Chosen for a dark
 * space / neon look that regrades well to blue and violet: `streak` (light streaks, the warp-speed feel), `city`
 * (the neon grid), `smoke` and `bloom` (nebula-like clouds), `shards` and `blade` (sharp neon geometry), `circle`
 * and `crt` (dark, calm rings and scan lines) and, from Backrooms, `shatter` (breaking glass, a drop shot) and
 * `static` (noise: reads as a starfield once graded). The bright or earthy scenes (truss, rain, chess, gauge,
 * mech) and the yellow-room ones (rooms, hall, wall, tape, frames, signs, dialogs, doorway) are left out: they
 * wash the blue-black out or carry text and tape of their own.
 */
export const S3RL_SCENES: readonly SceneId[] = [
  'streak',
  'city',
  'smoke',
  'bloom',
  'shards',
  'blade',
  'circle',
  'crt',
  'shatter',
  'static',
];

/**
 * Deep blue / violet space (the "Yeah Science" starfield and the user's "SELF TITLED" reference): a blue-black
 * night, indigo shadows, a violet key mid-tone and lilac highs; sky blue as the second hue, a hot magenta accent.
 */
export const S3RL_PALETTE: Palette = {
  night: [0.01, 0.012, 0.07],
  deep: [0.07, 0.05, 0.34],
  ultramarine: [0.3, 0.2, 0.95],
  periwinkle: [0.62, 0.55, 1.0],
  cyan: [0.2, 0.6, 1.0],
  accent: [1.0, 0.2, 0.55],
  teal: [0.25, 0.1, 0.55],
  tealLight: [0.75, 0.65, 1.0],
  paper: [0.9, 0.92, 1.0],
};

/**
 * The lettering (L6): Orbitron at weight 900 for the chrome titles (closest free match to the reference's wide
 * caps) and Audiowide for the lowercase secondary words and the lyric lines. Both OFL 1.1, Latin-1 woff2 subsets
 * shipped in `fonts/` with their licences.
 */
export const S3RL_LETTERING: Lettering = {
  treatment: 'chrome',
  chrome: 'S3RL Chrome',
  wide: 'S3RL Wide',
  files: [
    { family: 'S3RL Chrome', file: 'orbitron-black.woff2', weight: 900 },
    { family: 'S3RL Wide', file: 'audiowide.woff2', weight: 400 },
  ],
};

export const S3RL_TEXT: TextTheme = {
  shadow: [0.02, 0.02, 0.15],
  end: [0.55, 0.8, 1.0],
  endSoft: [0.85, 0.85, 1.0],
  lettering: S3RL_LETTERING,
};

// Original generic hype words in the register of the genre (energy, lights, the floor); nothing from S3RL's lyrics.
export const S3RL_VOICE: Voice = {
  cards: [
    ['Hands up', 'the lights are on', 'the floor is moving', 'and nobody is going home.'],
    ['Turn it up', 'one more time', 'the bass is in the walls', 'and the walls are singing.'],
    [
      'Feel the beat',
      'feel it in your chest',
      'we are all the same speed',
      'for three more minutes.',
    ],
    [
      'Light it up',
      'every colour at once',
      'the sky is a speaker',
      'and it is turned all the way up.',
    ],
  ],
  subtitles: [
    ['Everybody jump,', 'everybody scream,', 'this is the part you waited for.'],
    ['Close your eyes and count to four,', 'the drop is coming,', 'hold on to someone.'],
    ['Faster than the city,', 'brighter than the stars,', 'louder than the night.'],
    ['One more chorus,', 'one more time around,', 'we are not coming down.'],
  ],
  flying: [
    ['hands', 'up'],
    ['turn it', 'up'],
    ['feel', 'the beat'],
    ['light', 'it up'],
    ['one more', 'time'],
    ['jump', 'jump'],
  ],
  captions: [
    'Hands up high',
    'Turn it up',
    'Feel the beat',
    'Jump jump jump',
    'Louder and louder',
    'Light it up',
    'Never coming down',
    'One more time',
    'Everybody scream',
    'Here comes the drop',
    'Go go go',
    'Bass in your chest',
  ],
};

/**
 * Hard cuts on the beat (measured: shots 2–6 s, a hard cut every time, no slide or fade), so every rotation is
 * short and `hard` takes nine changes in ten. What remains is a fast dissolve in calm passages, a short glitch on
 * a rising boundary (the closest existing transition to the reference's warp) and a quick dissolve on a falling
 * one. Shots hold 2.5–6 s when calm. No loop: S3RL does not replay a cycle. The slow push-in, the zoom punch and
 * the single white flash on a drop come from the director (`punch`, `flash`) and the renderer, not from here.
 */
export const S3RL_EDITING: Editing = {
  calm: [{ kind: 'dissolve', beats: 1, min: 0.25, max: 0.6 }],
  mid: [{ kind: 'dissolve', beats: 1, min: 0.2, max: 0.45 }],
  rise: { kind: 'glitch', beats: 1, min: 0.2, max: 0.4 },
  fall: [{ kind: 'dissolve', beats: 1, min: 0.3, max: 0.8 }],
  fade: 'dissolve',
  respite: { kind: 'dissolve', beats: 2, min: 0.5, max: 1.2 },
  hard: 0.9,
  calmHold: [2.5, 6],
};

/**
 * The speakers' visibility plan. Shots are counted from the end of the track's opening sequence in blocks of
 * `block` shots (about 1–2 minutes). Each block holds one absence of `absent[0]..absent[1]` shots starting at
 * least `lead` shots into the block, so the speakers are on for 1 − absent/block of the shots (83–92%, inside the
 * measured 80–95%) and always leave and then return.
 */
export interface SpeakerPlan {
  /** Shots of the opening sequence (black, establishing shot, title cards), counted from 0: speakers hidden. */
  readonly openingShots: number;
  /** Shots per block. */
  readonly block: number;
  /** Shots at the start of a block that are always present. */
  readonly lead: number;
  /** Shortest and longest absence, in shots. */
  readonly absent: readonly [number, number];
}

export const SPEAKER_PLAN: SpeakerPlan = {
  // The director's opening: black, establishing shot, title card, establishing shot, title card.
  openingShots: 5,
  block: 24,
  lead: 4,
  absent: [2, 4],
};

/** What `speakersVisible` decides from. All of it is exposed by the Direction / Analysis the stage already has. */
export interface SpeakersInput {
  /** Seeds the absences (the director's track seed: the stage derives it from the track name). */
  readonly seed: number;
  /** 0-based shot count since the track's opening sequence began (the stage counts `Shot.serial` from there). */
  readonly shotIndex: number;
  /** The scene of the shot on screen (`Direction.shot.scene`). */
  readonly scene: SceneId;
  /** The music section (`Analysis.section`). */
  readonly section: string;
  /** True when this change lands on a beat (`Analysis.beat` on the cut frame, or a tempo not trusted). */
  readonly onBeat: boolean;
  /** True when the new shot comes in on a hard cut (`Direction.transition.kind === 'cut'`), not a dissolve or glitch. */
  readonly hard: boolean;
  /** Whether the speakers were visible until now. */
  readonly prev: boolean;
}

/**
 * Whether the schedule has the speakers away at this shot (`index` counts shots after the opening). Seeded and
 * pure: the same seed and index always answer the same.
 */
export function speakerAbsent(
  seed: number,
  index: number,
  plan: SpeakerPlan = SPEAKER_PLAN,
): boolean {
  if (index < 0) return false;
  const block = Math.floor(index / plan.block);
  const random = prng(hash(`speakers|${String(seed)}|${String(block)}`));
  const [lo, hi] = plan.absent;
  const length = lo + Math.floor(random() * (hi - lo + 1));
  const start = plan.lead + Math.floor(random() * (plan.block - plan.lead - length + 1));
  const at = index % plan.block;
  return at >= start && at < start + length;
}

/**
 * Whether the side speakers are on screen for this shot. Never during the opening sequence, a breakdown or calm
 * section, silence, or on a sequence card (title, end card, black). Otherwise present, except in the seeded
 * absences; the state changes (leaves or returns) only on a hard cut, as in the references, and holds through a
 * dissolve or glitch. A calm part or a break hides them on its first hard cut, wherever the beat is (the music
 * has just changed). The opening and the sequence cards hide them whatever the change: those cover the frame.
 * The seeded absences also wait for a cut on a beat.
 */
export function speakersVisible(input: SpeakersInput, plan: SpeakerPlan = SPEAKER_PLAN): boolean {
  const { shotIndex, scene, section, onBeat, hard, prev } = input;
  if (shotIndex < plan.openingShots) return false;
  if (!sceneOf(scene).playable) return false;
  if (!hard) return prev;
  if (section === 'break' || section === 'calm' || section === 'silence') return false;
  if (!onBeat) return prev;
  return !speakerAbsent(input.seed, shotIndex - plan.openingShots, plan);
}
