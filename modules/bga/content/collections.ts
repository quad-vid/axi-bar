// Collections (engine core): which scenes the director picks from, how they are graded and what they say. A scene
// can belong to several collections; its look is resolved as scene defaults → collection style → per-scene override.
import { BACKROOMS_EDITING, BACKROOMS_PALETTE, BACKROOMS_TEXT, BACKROOMS_VOICE } from './backrooms';
import { validateEditing, type Editing } from './editing';
import { isKnownKind } from './transitions';
import { LOOKS, SCENES, sceneOf, type Look, type SceneId } from './scenes';
import {
  S3RL_EDITING,
  S3RL_PALETTE,
  S3RL_SCENES,
  S3RL_TEXT,
  S3RL_VOICE,
  SPEAKER_PLAN,
  type SpeakerPlan,
} from './s3rl';
import type { Palette, TextTheme, Voice } from './theme';

/** Appearance shared by every scene of a collection. */
export interface Style {
  /** Look overrides for the scenes of the pool. */
  readonly look: Readonly<Partial<Look>>;
  /** The grading palette of every frame while the collection plays (default: ultramarine). */
  readonly palette?: Palette;
  /** The colours of the title and end cards (default: ultramarine's). */
  readonly text?: TextTheme;
}

export interface Collection {
  readonly id: string;
  /** Shown in the settings and the panel. */
  readonly label: string;
  /** Ordered pool for automatic selection; sequence-only shots are independent. */
  readonly scenes: readonly SceneId[];
  readonly style: Style;
  readonly overrides?: Readonly<Partial<Record<SceneId, Readonly<Partial<Look>>>>>;
  /** The establishing shot a track opens on, between its first title cards (default `mech`). */
  readonly opening?: SceneId;
  /** The scene a breakdown opens on, with the break word (default `whiteout`, the white word card). */
  readonly breakdown?: SceneId;
  /** The verse of title cards, subtitles and captions (default: the ultramarine verse). */
  readonly voice?: Voice;
  /** The editing grammar: transitions and the loop (default: the ultramarine one). */
  readonly editing?: Editing;
  /** The side speakers' visibility plan (only S3RL Classic has speakers). */
  readonly speakers?: SpeakerPlan;
}

/** The original collection: the ultramarine BGA of the reference `sm7129478`, in its playable order. */
export const DEFAULT_COLLECTION: Collection = {
  id: 'default',
  label: 'Ultramarine',
  scenes: [
    'mech',
    'truss',
    'shards',
    'gauge',
    'streak',
    'city',
    'crt',
    'blade',
    'rain',
    'circle',
    'smoke',
    'bloom',
    'chess',
  ],
  style: { look: {} },
};

/**
 * Backrooms: endless mono-yellow rooms, found footage and a collage of the loop, after the music video "Looping
 * the Rooms (Larping the Rooms)" (Remix). See README "Backrooms".
 */
export const BACKROOMS: Collection = {
  id: 'backrooms',
  label: 'Backrooms',
  scenes: [
    'rooms',
    'hall',
    'wall',
    'static',
    'tape',
    'frames',
    'signs',
    'shatter',
    'dialogs',
    'doorway',
  ],
  style: { look: {}, palette: BACKROOMS_PALETTE, text: BACKROOMS_TEXT },
  opening: 'rooms',
  breakdown: 'doorway',
  voice: BACKROOMS_VOICE,
  editing: BACKROOMS_EDITING,
};

/**
 * S3RL Classic: a dark blue / violet space background cut hard on the beat, between side speakers, after the
 * recurring S3RL music-video edit. Its scenes are reused from the other collections. See README "S3RL Classic".
 */
export const S3RL: Collection = {
  id: 's3rl',
  label: 'S3RL Classic',
  scenes: S3RL_SCENES,
  style: { look: {}, palette: S3RL_PALETTE, text: S3RL_TEXT },
  // The Backrooms `static` keeps its noise but not the camcorder tape of the yellow rooms.
  overrides: { static: { vhs: 0 } },
  opening: 'bloom',
  breakdown: 'circle',
  voice: S3RL_VOICE,
  editing: S3RL_EDITING,
  speakers: SPEAKER_PLAN,
};

export const COLLECTIONS: readonly Collection[] = [DEFAULT_COLLECTION, BACKROOMS, S3RL];

/** The collection with this id, or the default one. */
export function collectionOf(id: string | undefined): Collection {
  return COLLECTIONS.find((c) => c.id === id) ?? DEFAULT_COLLECTION;
}

/** Throws an actionable error when a collection is not usable. */
export function validateCollection(c: Collection): void {
  const where = `collection "${c.id}"`;
  if (!c.id) throw new Error('collection without an id: give every collection a non-empty id');
  if (c.scenes.length === 0) throw new Error(`${where} has no scenes: list at least one in scenes`);
  const known = new Set<string>(SCENES);
  for (const id of [...c.scenes, c.opening, c.breakdown]) {
    if (id !== undefined && !known.has(id))
      throw new Error(`${where} names scene "${id}", which is not in the registry (scenes.ts)`);
  }
  for (const id of c.scenes)
    if (!sceneOf(id).playable)
      throw new Error(
        `${where} pools "${id}", which is a sequence scene: pool only playable scenes`,
      );
  if (new Set(c.scenes).size !== c.scenes.length)
    throw new Error(`${where} lists a scene twice: every pooled scene must be unique`);
  for (const id of Object.keys(c.overrides ?? {}))
    if (!c.scenes.includes(id as SceneId))
      throw new Error(
        `${where} overrides "${id}", which is not in its pool: overrides apply to pooled scenes only`,
      );
  const voice = c.voice;
  if (
    voice &&
    (voice.cards.length === 0 || voice.subtitles.length === 0 || voice.captions.length === 0)
  )
    throw new Error(`${where} has an empty voice list: give it cards, subtitles and captions`);
  if (c.editing) validateEditing(where, c.editing, isKnownKind);
}

for (const c of COLLECTIONS) validateCollection(c);
if (new Set(COLLECTIONS.map((c) => c.id)).size !== COLLECTIONS.length)
  throw new Error('duplicate collection id: every collection id must be unique');

/** Scene defaults → collection style → per-scene override. Scenes outside the pool keep their default look. */
export function resolveLook(collection: Collection, scene: SceneId): Look {
  if (!collection.scenes.includes(scene)) return { ...LOOKS[scene] };
  return { ...LOOKS[scene], ...collection.style.look, ...collection.overrides?.[scene] };
}
