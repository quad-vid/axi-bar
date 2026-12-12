// The Backrooms collection's style data (engine core: plain numbers and text, no GL). Reference: the music video
// "Looping the Rooms (Larping the Rooms)" (Remix) by The Larping Tombstone, 150 s, read from its 77 storyboard
// frames and a frame-by-frame capture (see README "Backrooms").
import type { Editing } from './editing';
import type { Palette, TextTheme, Voice } from './theme';

/**
 * Measured on the reference: the median colour of each luma band over all 77 storyboard frames gives the ramp
 * (night 0–32, deep 32–64, the key mid-tone 96–128, the high mid-tones 160–192); 84% of its saturated pixels sit
 * at hue 40–50° (mustard ochre). The second hue is the blue of the taped frames, the accent the dark red of the
 * sofa, the end card burnt orange; the high-key white is the fluorescent panel's.
 */
export const BACKROOMS_PALETTE: Palette = {
  night: [0.043, 0.051, 0.039],
  deep: [0.208, 0.188, 0.118],
  ultramarine: [0.514, 0.459, 0.235],
  periwinkle: [0.698, 0.686, 0.624],
  cyan: [0.3, 0.55, 0.72],
  accent: [0.62, 0.12, 0.06],
  teal: [0.8, 0.42, 0.12],
  tealLight: [1.0, 0.78, 0.45],
  paper: [0.96, 0.96, 0.84],
};

export const BACKROOMS_TEXT: TextTheme = {
  shadow: [0.08, 0.06, 0.0],
  end: [1.0, 0.82, 0.5],
  endSoft: [0.98, 0.93, 0.8],
};

// Original verse in the reference's register: a loop that will not end, doors, the hum, an exit that is not
// there. Short, plain, a little desperate. Nothing is taken from the song's lyrics.
export const BACKROOMS_VOICE: Voice = {
  cards: [
    [
      'The carpet is damp',
      'the lights have one note',
      'and every door I open',
      'opens on the same room.',
    ],
    [
      'I counted the walls',
      'and the walls counted back',
      'somewhere a number',
      'was left out on purpose.',
    ],
    [
      'There is a hum',
      'older than the building',
      'it was here before the yellow',
      'it will stay after the light.',
    ],
    ['Turn left at the pillar', 'turn left again', 'the pillar is still there', 'so am I.'],
  ],
  subtitles: [
    ['I pulled the tape out,', 'I pushed the reset in,', 'and woke up on the same floor.'],
    [
      'Behind the door I saw my back,',
      'behind my back there was a door,',
      'I did not turn around.',
    ],
    [
      'The exit was here a moment ago,',
      'the sign is still humming,',
      'the arrow points at the wall.',
    ],
    ['Round and round the corridor,', 'again, again, again,', 'the carpet keeps the count.'],
  ],
  captions: [
    'Round and round, again and again',
    'Every door opens on this room',
    'Is the exit still not here?',
    'The lights hum one note',
    'I pulled the tape and pushed reset',
    'Behind the door I saw my back',
    'Deeper into the yellow dream',
    'It goes on and on and on',
    'Walk and walk, nothing changes',
    'The wallpaper remembers me',
    'Somewhere a phone is ringing',
    'Do not trust the exit sign',
  ],
};

/**
 * The reference's editing, measured frame by frame (24 fps, 3602 frames, see README "Backrooms"). It runs at 160
 * BPM. Calm passages cut every 8 beats, about half of them hard and half on a transition: a plain linear crossfade
 * (long 1.17–1.67 s, short 0.33–0.75 s) or a dip through black (0.33–1.67 s). Part changes break in on stutters of
 * 2–5 single frames (0.08–0.21 s). Each chorus opens on the loop: a bar of four shots cut on the beat and replayed
 * identically three times, then about 16 beats of different shots, one a beat.
 */
export const BACKROOMS_EDITING: Editing = {
  calm: [
    { kind: 'crossfade', beats: 4, min: 1.15, max: 1.7 },
    { kind: 'dip', beats: 1, span: 4, min: 0.33, max: 1.7 },
  ],
  mid: [
    { kind: 'crossfade', beats: 1, span: 2, min: 0.3, max: 0.75 },
    { kind: 'stutter', beats: 0.5, min: 0.08, max: 0.21 },
  ],
  soft: { kind: 'crossfade', beats: 1, span: 2, min: 0.3, max: 0.75, chance: 0.3, below: 0.55 },
  rise: { kind: 'stutter', beats: 0.5, min: 0.08, max: 0.21 },
  fall: [
    { kind: 'crossfade', beats: 4, min: 1.15, max: 1.7 },
    { kind: 'dip', beats: 1, span: 4, min: 0.33, max: 1.7 },
  ],
  fade: 'crossfade',
  respite: { kind: 'crossfade', beats: 4, min: 1.15, max: 1.7 },
  hard: 0.5,
  // Calm holds of 8 beats (3 s at 160 BPM) and up to about 10 s in the reference.
  calmHold: [3, 10],
  // The breakdown: lyric lines typed on black, through black, before the doorway (79–94 s in the reference).
  breakLines: 6,
  // Choruses 48 and 65 s apart each open on a loop: the rest stays below that.
  loop: { shots: 4, cycles: 3, run: 16, minEnergy: 0.6, chance: 0.08, rest: 24 },
};
