// The scene registry (engine core): every scene is declared once here, and every other scene list (ids, the
// playable order, moods, looks, text traits) is derived from it. Adding a scene means adding one descriptor here
// and its GLSL source in `scene-shaders.ts` (the GL backend; core never imports GL code).

/** How a scene is graded and smeared by the post passes (style data: plain numbers, no GL types). */
export interface Look {
  /** 0 ultramarine, 1 cyan, 2 white high-key, 3 teal. */
  tint: number;
  crt: boolean;
  /** Mosaic block size in screen px (0 = off). */
  pixel: number;
  /** How much of the previous frame survives (motion smear). */
  trail: number;
  /** Per-frame zoom of the trail (>1 streams outward). */
  zoom: number;
  /** VHS tape 0..1: line jitter, a rolling tracking band, head-switching noise, chroma bleed (absent or 0: off). */
  vhs?: number;
  /** Letterbox bars: the fraction of the frame height each bar covers, 0..0.3 (absent or 0: none). */
  letterbox?: number;
}

/** A tunable parameter of a scene (or, later, of an effect). */
export interface ParamDef {
  type: 'float' | 'int';
  min: number;
  max: number;
  default: number;
  step: number;
  label: string;
}

export interface SceneDescriptor<Id extends string = string> {
  id: Id;
  /**
   * Mood: how much energy the scene carries and how bright it is, both 0..1. The director picks the playable
   * scene whose mood is closest to the music's. Meaningless (but still valid) for non-playable scenes.
   */
  profile: { energy: number; bright: number };
  /** Picked by the director by itself (the rest are part of sequences). */
  playable: boolean;
  /** Relative selection weight (defaults to 1). */
  selectionWeight?: number;
  tags: readonly string[];
  params: readonly ParamDef[];
  look: Look;
  /**
   * The scene's main text is the three-line subtitle: `typed` writes itself in (instrument-like shots),
   * `cut` cuts in whole with the shot. Absent: the scene has no subtitle as main text.
   */
  subtitle?: 'typed' | 'cut';
  /**
   * The scene's main text is a centred one-line caption from the collection's voice, shown on `chance` of its
   * shots: `small` at the foot of the frame, `big` as large pixel lettering across it; `typed` writes it in.
   */
  caption?: { chance: number; size: 'small' | 'big'; typed: boolean };
  /** The scene's main text is a camcorder's on-screen display (mode, tape speed, date and a running clock). */
  osd?: boolean;
}

/** Throws an actionable error when a descriptor is not usable. */
export function validateScene(s: SceneDescriptor): void {
  const where = `scene "${s.id}"`;
  if (!s.id) throw new Error('scene without an id: give every descriptor a non-empty id');
  for (const key of ['energy', 'bright'] as const) {
    const v = s.profile[key];
    if (!Number.isFinite(v) || v < 0 || v > 1)
      throw new Error(`${where} has profile.${key} = ${v}: it must be within 0..1`);
  }
  validateParams(where, s.params);
  const { vhs = 0, letterbox = 0 } = s.look;
  if (!(vhs >= 0 && vhs <= 1))
    throw new Error(`${where} has look.vhs = ${vhs}: it must be within 0..1`);
  if (!(letterbox >= 0 && letterbox <= 0.3))
    throw new Error(`${where} has look.letterbox = ${letterbox}: it must be within 0..0.3`);
  if (s.caption && !(s.caption.chance >= 0 && s.caption.chance <= 1))
    throw new Error(`${where} has caption.chance = ${s.caption.chance}: it must be within 0..1`);
}

/** Throws an actionable error when a param list is not usable (shared by scenes and post effects). */
export function validateParams(where: string, params: readonly ParamDef[]): void {
  for (const p of params) {
    if (p.min > p.max)
      throw new Error(`${where} param "${p.label}" has min ${p.min} above max ${p.max}`);
    if (!(p.default >= p.min && p.default <= p.max))
      throw new Error(
        `${where} param "${p.label}" has default ${p.default} outside ${p.min}..${p.max}: pick a default within min..max`,
      );
  }
}

/** Validates every descriptor and that ids are unique. */
export function validateRegistry(list: readonly SceneDescriptor[]): void {
  const seen = new Set<string>();
  for (const s of list) {
    if (seen.has(s.id))
      throw new Error(`duplicate scene id "${s.id}": every scene id must be unique`);
    seen.add(s.id);
    validateScene(s);
  }
}

const look = (tint: number, crt: boolean, pixel: number, trail: number, zoom: number): Look => ({
  tint,
  crt,
  pixel,
  trail,
  zoom,
});

/** Order matters: it is the scene order and, for the playable ones, the order of the seeded pick. */
export const REGISTRY = [
  {
    id: 'mech',
    profile: { energy: 0.4, bright: 0.45 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.55, 1.004),
    subtitle: 'cut',
  },
  {
    id: 'truss',
    profile: { energy: 0.7, bright: 0.85 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.35, 1.006),
  },
  {
    id: 'shards',
    profile: { energy: 0.8, bright: 0.6 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.3, 1.0),
    subtitle: 'cut',
  },
  {
    id: 'gauge',
    profile: { energy: 0.6, bright: 0.5 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.5, 1.003),
    subtitle: 'typed',
  },
  {
    id: 'streak',
    profile: { energy: 0.7, bright: 0.7 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.62, 1.01),
    subtitle: 'typed',
  },
  {
    id: 'city',
    profile: { energy: 0.85, bright: 0.55 },
    playable: true,
    tags: [],
    params: [],
    look: look(1, false, 7, 0.35, 1.01),
  },
  {
    id: 'crt',
    profile: { energy: 0.5, bright: 0.25 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, true, 0, 0.7, 1.0),
  },
  {
    id: 'blade',
    selectionWeight: 0.8,
    profile: { energy: 0.9, bright: 0.55 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.6, 1.0),
    subtitle: 'cut',
  },
  {
    id: 'rain',
    profile: { energy: 0.4, bright: 0.85 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.45, 0.998),
  },
  {
    id: 'whiteout',
    profile: { energy: 0, bright: 0 },
    playable: false,
    tags: ['sequence'],
    params: [],
    look: look(2, false, 0, 0.2, 1.0),
  },
  {
    id: 'circle',
    profile: { energy: 0.2, bright: 0.2 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, true, 0, 0.4, 1.0),
  },
  {
    id: 'smoke',
    profile: { energy: 0.3, bright: 0.4 },
    playable: true,
    tags: [],
    params: [],
    look: look(1, false, 0, 0.78, 1.012),
  },
  {
    id: 'title',
    profile: { energy: 0, bright: 0 },
    playable: false,
    tags: ['sequence'],
    params: [],
    look: look(0, false, 0, 0.2, 1.0),
  },
  {
    id: 'black',
    profile: { energy: 0, bright: 0 },
    playable: false,
    tags: ['sequence'],
    params: [],
    look: look(0, false, 0, 0, 1.0),
  },
  {
    id: 'endcard',
    profile: { energy: 0, bright: 0 },
    playable: false,
    tags: ['sequence'],
    params: [],
    look: look(3, false, 0, 0.2, 1.0),
  },
  {
    id: 'bloom',
    selectionWeight: 1.5,
    profile: { energy: 0.25, bright: 0.5 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.3, 1.002),
    subtitle: 'cut',
  },
  {
    id: 'chess',
    profile: { energy: 0.55, bright: 0.8 },
    playable: true,
    tags: [],
    params: [],
    look: look(0, false, 0, 0.4, 1.003),
    subtitle: 'cut',
  },
  // Backrooms (see collections.ts and README "Backrooms"): mono-yellow rooms, found footage and the collage.
  {
    id: 'rooms',
    profile: { energy: 0.3, bright: 0.75 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: { ...look(0, false, 0, 0.3, 1.002), vhs: 0.3 },
    caption: { chance: 0.45, size: 'small', typed: false },
  },
  {
    id: 'hall',
    profile: { energy: 0.45, bright: 0.3 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: { ...look(0, false, 0, 0.45, 1.004), vhs: 0.45, letterbox: 0.12 },
    caption: { chance: 0.55, size: 'small', typed: true },
  },
  {
    id: 'wall',
    profile: { energy: 0.4, bright: 0.45 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: { ...look(0, false, 0, 0.2, 1.0), vhs: 0.4 },
    caption: { chance: 1, size: 'big', typed: true },
  },
  {
    id: 'static',
    profile: { energy: 0.6, bright: 0.3 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: { ...look(0, true, 0, 0.25, 1.0), vhs: 0.6 },
    caption: { chance: 0.4, size: 'small', typed: true },
  },
  {
    id: 'tape',
    profile: { energy: 0.35, bright: 0.35 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: { ...look(0, false, 0, 0.4, 1.0), vhs: 1 },
    osd: true,
  },
  {
    id: 'frames',
    profile: { energy: 0.55, bright: 0.6 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: look(0, false, 0, 0.45, 1.008),
    caption: { chance: 0.5, size: 'small', typed: false },
  },
  {
    id: 'signs',
    profile: { energy: 0.8, bright: 0.65 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: look(0, false, 0, 0.3, 1.0),
  },
  {
    id: 'shatter',
    profile: { energy: 0.9, bright: 0.3 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: look(0, false, 0, 0.55, 1.003),
  },
  {
    id: 'dialogs',
    profile: { energy: 0.7, bright: 0.9 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: look(0, false, 0, 0.2, 1.0),
  },
  {
    id: 'doorway',
    profile: { energy: 0.12, bright: 0.15 },
    playable: true,
    tags: ['backrooms'],
    params: [],
    look: { ...look(0, false, 0, 0.6, 1.0), letterbox: 0.12, vhs: 0.25 },
    caption: { chance: 0.6, size: 'small', typed: true },
  },
] as const satisfies readonly SceneDescriptor[];

validateRegistry(REGISTRY);

export type SceneId = (typeof REGISTRY)[number]['id'];

const byId = new Map<string, SceneDescriptor>(REGISTRY.map((s) => [s.id, s]));

/** The descriptor of a scene. */
export const sceneOf = (id: SceneId): SceneDescriptor => byId.get(id)!;

export const SCENES: readonly SceneId[] = REGISTRY.map((s) => s.id);

/** Scenes the director picks by itself (the rest are part of sequences). */
export const PLAYABLE: readonly SceneId[] = REGISTRY.filter((s) => s.playable).map((s) => s.id);

/** Mood of each scene. The director only weighs the playable ones; the rest are never picked by mood. */
export const PROFILES = Object.fromEntries(REGISTRY.map((s) => [s.id, { ...s.profile }])) as Record<
  SceneId,
  { energy: number; bright: number }
>;

export const LOOKS = Object.fromEntries(REGISTRY.map((s) => [s.id, s.look])) as Record<
  SceneId,
  Look
>;
