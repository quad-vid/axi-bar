// What the chip, the panel and the stage share: settings, the media track, and the bus messages.
import { collectionOf } from '../content/collections';

export type Quality = 'low' | 'medium' | 'high';

export interface BgaSettings {
  /** Scene render scale (the post pass always runs at full resolution). */
  scale: number;
  fps: 30 | 60;
  /** React to windows: halos, light shafts, focus shockwaves, workspace cards. */
  windows: boolean;
  /** White flash strength: 1 full, 0.5 soft, 0 off. */
  flashes: number;
  /** Camera speed multiplier. */
  speed: number;
  autostart: boolean;
  /** The id of the collection that plays (an unknown id reads as the default one). */
  collection: string;
}

const SCALE: Record<Quality, number> = { low: 0.35, medium: 0.5, high: 0.75 };
const FLASHES: Record<string, number> = { full: 1, soft: 0.5, off: 0 };
const SPEED: Record<string, number> = { calm: 0.7, normal: 1, wild: 1.4 };

export function readSettings(value: unknown): BgaSettings {
  const o = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const quality =
    typeof o.quality === 'string' && o.quality in SCALE ? (o.quality as Quality) : 'medium';
  return {
    scale: SCALE[quality],
    fps: o.fps === 30 || o.fps === '30' ? 30 : 60,
    windows: o.windows !== false,
    flashes: typeof o.flashes === 'string' && o.flashes in FLASHES ? FLASHES[o.flashes]! : 1,
    speed: typeof o.speed === 'string' && o.speed in SPEED ? SPEED[o.speed]! : 1,
    autostart: o.autostart === true,
    collection: collectionOf(typeof o.collection === 'string' ? o.collection : undefined).id,
  };
}

export interface Track {
  title: string;
  artist: string;
}

/** The current media session's title and artist, when something is playing. */
export function readTrack(value: unknown): Track | null {
  const o =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
  const session = o?.currentSession;
  if (typeof session !== 'object' || session === null) return null;
  const s = session as Record<string, unknown>;
  const title = typeof s.title === 'string' ? s.title.replace(/[‪-‮⁦-⁩]/gu, '').trim() : '';
  const artist = typeof s.artist === 'string' ? s.artist.replace(/[‪-‮⁦-⁩]/gu, '').trim() : '';
  return title || artist ? { title, artist } : null;
}

/** Panel / chip → stage, on the module topic `cmd`. */
export type BgaCommand =
  | { action: 'next' }
  | { action: 'flash' }
  | { action: 'lock'; scene: string | null }
  | { action: 'close' };

/** Stage → chip / panel, on the module topic `state`, twice a second. */
export interface BgaState {
  running: boolean;
  scene: string;
  section: string;
  bpm: number;
  confidence: number;
  /** Eight coarse levels, 0..1. */
  meter: number[];
  /** The word the title cards use for this track. */
  track: string;
  /** A fullscreen window hides the stage (it then renders at 2 fps). */
  hidden: boolean;
  /** The monitor this stage covers (each monitor has its own stage). */
  monitor: string | null;
  /** The id of the collection playing. */
  collection: string;
}

/**
 * Whether a stage message is about the stage on `mine` (this window's monitor). When either side does
 * not know its monitor yet, the message counts.
 */
export function sameMonitor(data: unknown, mine: string | null): boolean {
  const theirs =
    typeof data === 'object' && data !== null ? (data as { monitor?: unknown }).monitor : undefined;
  return typeof theirs !== 'string' || mine === null || theirs === mine;
}

export function readState(value: unknown): BgaState | null {
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  if (o.running !== true) return null;
  return {
    running: true,
    scene: typeof o.scene === 'string' ? o.scene : 'black',
    section: typeof o.section === 'string' ? o.section : 'silence',
    bpm: typeof o.bpm === 'number' ? o.bpm : 0,
    confidence: typeof o.confidence === 'number' ? o.confidence : 0,
    meter: Array.isArray(o.meter)
      ? (o.meter as unknown[]).map((v) => (typeof v === 'number' ? v : 0)).slice(0, 8)
      : [],
    track: typeof o.track === 'string' ? o.track : '',
    hidden: o.hidden === true,
    monitor: typeof o.monitor === 'string' ? o.monitor : null,
    collection: collectionOf(typeof o.collection === 'string' ? o.collection : undefined).id,
  };
}
