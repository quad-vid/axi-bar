// Style bible for the "ultramarine" BGA look (reference: a beatmania IIDX-era BGA, see README):
// palette, typography and the text the overlay prints. Pure: seeded, no DOM.

/** Colours as linear-ish 0..1 RGB, shared by the shaders (uniforms) and the 2D overlay (CSS). */
export const PALETTE = {
  /** Near-black navy: the darkest a frame gets (never pure black except black frames). */
  night: [0.008, 0.008, 0.07],
  /** Deep ultramarine of shadows. */
  deep: [0.03, 0.03, 0.42],
  /** The signature electric ultramarine. */
  ultramarine: [0.16, 0.16, 1.0],
  /** Periwinkle mid-tones. */
  periwinkle: [0.55, 0.55, 1.0],
  /** Cyan of the "digital city" and smoke shots. */
  cyan: [0.12, 0.62, 1.0],
  /** Hot pink-red accent: gauge rings, blade tips, specks. Used sparingly. */
  accent: [1.0, 0.19, 0.38],
  /** Dark teal of the end card. */
  teal: [0.0, 0.42, 0.45],
  /** What the end card's highlights blend toward (half and half with `teal`). */
  tealLight: [0.6, 0.9, 0.9],
  /** The near-white high-key frames blend into (the white break card). */
  paper: [0.93, 0.95, 1.0],
} as const;

export type Rgb = readonly [number, number, number];

/**
 * A grading palette: what the post pass maps every scene's luminance, accent and cyan channels to. Each key is a
 * role in the ramp, named after its ultramarine colour: `night` (black point), `deep` (shadows), `ultramarine`
 * (the key mid-tone), `periwinkle` (high mid-tones), `cyan` (the second hue: a scene's cyan channel and tint 1),
 * `accent` (the accent channel), `teal` and `tealLight` (tint 3, the end card) and `paper` (tint 2, high-key).
 * A collection's style can replace it as a whole.
 */
export type Palette = { readonly [K in keyof typeof PALETTE]: Rgb };

/** The colours the 2D overlay sets its title cards and end card in (alpha stays with each use). */
export interface TextTheme {
  /** Drop shadow under title cards. */
  shadow: Rgb;
  /** The end card's first word. */
  end: Rgb;
  /** The rest of the end card. */
  endSoft: Rgb;
  /** Own fonts and lettering treatments (a collection's); absent: the system faces and plain text. */
  lettering?: Lettering;
}

/** A font file a collection ships next to the module (`fonts/<file>`), registered under `family`. */
export interface FontFile {
  readonly family: string;
  readonly file: string;
  readonly weight: number;
}

/**
 * A collection's lettering: which shipped families it sets text in and with which treatment. `chrome`: title
 * cards in a chrome gradient (`chrome` family, uppercase), secondary words flying in with a glow (`wide` family,
 * lowercase), lyric lines in white `wide` caps with a coloured outline. Until the files load the overlay draws
 * in the system faces of `FONTS`.
 */
export interface Lettering {
  readonly treatment: 'chrome';
  readonly chrome: string;
  readonly wide: string;
  readonly files: readonly FontFile[];
}

const byte = (r: number, g: number, b: number): Rgb => [r / 255, g / 255, b / 255];

/** The ultramarine overlay colours (the reference's). */
export const ULTRAMARINE_TEXT: TextTheme = {
  shadow: byte(0, 0, 30),
  end: [0.18, 0.72, 0.76],
  endSoft: byte(200, 236, 236),
};

export function css([r, g, b]: Rgb, alpha = 1): string {
  const c = (v: number): number => Math.round(Math.min(Math.max(v, 0), 1) * 255);
  return `rgba(${String(c(r))},${String(c(g))},${String(c(b))},${String(alpha)})`;
}

/** Typography: a grotesque for cards, a narrow monospace-ish face for HUD lines. */
export const FONTS = {
  card: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  hud: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
} as const;

/** Deterministic 32-bit PRNG (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a hash of a string. */
export function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length) % items.length]!;
}

// Original verse in the reference's register: short, grave, slightly off-kilter English about light,
// machines and memory. Four-line stanzas go on title cards, three-line ones are the small subtitles.
const CARD_STANZAS: readonly (readonly string[])[] = [
  [
    'Light and iron',
    'kept their promise under the ground',
    'and the engine that remembers the sky',
    'still turns for no one in this age.',
  ],
  [
    'A blue signal',
    'was sent before the cities had names',
    'and the wheel that carried it',
    'does not know how to stop.',
  ],
  [
    'Cold water and wire',
    'the old tower listens to the night',
    'counting the hearts that passed through',
    'and forgetting none of them.',
  ],
  [
    'Under a frozen star',
    'the carriage of glass keeps running',
    'it was built to arrive',
    'it was never told where.',
  ],
  [
    'Silence and voltage',
    'the machine dreams in ultramarine',
    'of a hand that once held it',
    'and of the hand that let go.',
  ],
  [
    'Every gear is a vow',
    'every vow is a little rust',
    'and the rust is how the iron',
    'remembers that it was loved.',
  ],
];

const SUBTITLE_STANZAS: readonly (readonly string[])[] = [
  [
    'My signal carries a quiet confession,',
    'binding the distance to a younger light,',
    'making it a promise and keeping watch.',
  ],
  [
    'The rail is singing in the dark,',
    'a song with no first verse,',
    'only the arrival repeating.',
  ],
  ['I gave the engine my name,', 'it gave me back a frequency,', 'and we both forgot the reason.'],
  [
    'Blue is the colour of waiting,',
    'white is the moment it ends,',
    'nothing in between is ever still.',
  ],
  [
    'The tower counts to one hundred,',
    'then begins again from zero,',
    'as if the night could be undone.',
  ],
  ['Hold the lever down,', 'let the pressure find the sky,', 'the city will remember us in light.'],
  ['A thousand windows open,', 'none of them look outside,', 'all of them are looking for you.'],
];

/**
 * The verse a collection prints: four-line stanzas for title cards, three-line ones for subtitles, and single
 * lines for captions (the centred one-liners of some scenes).
 */
export interface Voice {
  cards: readonly (readonly string[])[];
  subtitles: readonly (readonly string[])[];
  captions: readonly string[];
  /** Short word pairs that fly in beside a chrome title ("get" / "your"); only collections with lettering. */
  flying?: readonly (readonly string[])[];
}

/** The ultramarine verse; its captions are the subtitle lines. */
export const ULTRAMARINE_VOICE: Voice = {
  cards: CARD_STANZAS,
  subtitles: SUBTITLE_STANZAS,
  captions: SUBTITLE_STANZAS.flat(),
};

/** Words a card uses: letters only, 3+ characters. */
function words(text: string): string[] {
  return text
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3)
    .map((w) => w.slice(0, 16));
}

const capital = (w: string): string => (w ? w[0]!.toUpperCase() + w.slice(1) : w);

export interface TrackText {
  /** The word title cards use ("Chariot" in "Chariot:1"). */
  cardWord: string;
  /** The word the white break card spells out letter by letter. */
  breakWord: string;
  /** A short phrase printed as large dim ghost text, cut by the frame edge. */
  ghost: string;
  /** End card: "<first> to <last>" style line. */
  end: string;
  /** A stable code for HUD lines, e.g. "SIRD-643". */
  code: string;
}

/** Everything the overlay prints for one track, derived from its title and artist. */
export function trackText(title: string | undefined, artist: string | undefined): TrackText {
  const t = (title ?? '').trim();
  const a = (artist ?? '').trim();
  const tw = words(t);
  const aw = words(a);
  const random = prng(hash(`${t}\u0000${a}`));
  const longest = (list: string[]): string | undefined =>
    list.reduce<string | undefined>(
      (best, w) => (best === undefined || w.length > best.length ? w : best),
      undefined,
    );
  const cardWord = capital(tw[tw.length - 1] ?? longest(aw) ?? 'Axis');
  const breakWord = capital(
    longest(tw.filter((w) => w.toLowerCase() !== cardWord.toLowerCase())) ?? tw[0] ?? 'Insanity',
  );
  const ghostSource = aw.length > 0 ? aw : tw;
  const ghost = ghostSource.slice(0, 2).map(capital).join(' ') || 'Blue Signal';
  const first = capital(tw[0] ?? 'Light');
  const last = capital(tw[tw.length - 1] ?? 'Iron');
  const end = first === last ? first : `${first}  to  ${last}`;
  const letters = 'ABCDEFGHKLMNPRSTVWXZ';
  let code = '';
  for (let i = 0; i < 4; i++) code += letters[Math.floor(random() * letters.length)]!;
  code += `-${String(100 + Math.floor(random() * 900))}`;
  return { cardWord, breakWord, ghost, end, code };
}

export function cardStanza(
  random: () => number,
  voice: Voice = ULTRAMARINE_VOICE,
): readonly string[] {
  return pick(voice.cards, random);
}

export function subtitleStanza(
  random: () => number,
  voice: Voice = ULTRAMARINE_VOICE,
): readonly string[] {
  return pick(voice.subtitles, random);
}

export function caption(random: () => number, voice: Voice = ULTRAMARINE_VOICE): string {
  return pick(voice.captions, random);
}

/** "Last mutation:CHROME-SIRD-643": the HUD line of smoke shots, naming the focused app. */
export function hudLine(process: string | undefined, code: string): string {
  const name = (process ?? '')
    .replace(/\.exe$/iu, '')
    .replace(/[^A-Za-z0-9]/gu, '')
    .toUpperCase()
    .slice(0, 10);
  return `Last mutation:${name || 'FIRST'}-${code}`;
}

export interface HudData {
  process: string | undefined;
  code: string;
  bpm: number;
  confidence: number;
  section: string;
  bar: number;
  desk: { workspace: string; windows: number } | null;
}

/**
 * A HUD line in the reference's "Label:VALUE-CODE" format, about the music or the desktop; `null` when
 * there is nothing to report (no tempo yet, no GlazeWM).
 */
export function hudReading(
  kind: 'focus' | 'tempo' | 'section' | 'desk',
  d: HudData,
): string | null {
  const word = (v: string): string =>
    v
      .replace(/\.exe$/iu, '')
      .replace(/[^A-Za-z0-9]/gu, '')
      .toUpperCase()
      .slice(0, 10);
  switch (kind) {
    case 'focus':
      return d.process ? hudLine(d.process, d.code) : null;
    case 'tempo':
      return d.bpm > 0 && d.confidence > 0.2
        ? `Tempo:${String(Math.round(d.bpm))}-LOCK-${String(Math.round(d.confidence * 100))}`
        : null;
    case 'section':
      return `Section:${word(d.section)}-${String(d.bar).padStart(4, '0')}`;
    case 'desk':
      return d.desk
        ? `Workspace:${word(d.desk.workspace) || '0'}-WINDOWS-${String(d.desk.windows)}`
        : null;
  }
}

/** "I n s a n i t y": the letter-spaced word of the white break card. */
export function spaced(word: string): string {
  return [...word].join(' ');
}
