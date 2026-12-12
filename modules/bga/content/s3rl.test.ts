// The S3RL Classic collection: its pool, grading, editing grammar and the speakers' visibility schedule.
import { describe, expect, it } from 'vitest';
import type { Section } from '../engine/audio';
import {
  BACKROOMS,
  COLLECTIONS,
  DEFAULT_COLLECTION,
  S3RL,
  collectionOf,
  resolveLook,
  validateCollection,
} from './collections';
import { validateEditing } from './editing';
import { LOOKS, sceneOf } from './scenes';
import { PALETTE } from './theme';
import { isKnownKind } from './transitions';
import {
  S3RL_EDITING,
  S3RL_PALETTE,
  SPEAKER_PLAN,
  speakerAbsent,
  speakersVisible,
  type SpeakersInput,
} from './s3rl';

const luma = ([x, y, z]: readonly number[]): number => 0.2126 * x! + 0.7152 * y! + 0.0722 * z!;

describe('S3RL Classic collection', () => {
  it('is registered, valid and found by id', () => {
    expect(S3RL.id).toBe('s3rl');
    expect(S3RL.label).toBe('S3RL Classic');
    expect(COLLECTIONS.map((c) => c.id)).toEqual(['default', 'backrooms', 's3rl']);
    expect(collectionOf('s3rl')).toBe(S3RL);
    expect(() => validateCollection(S3RL)).not.toThrow();
  });

  it('pools only existing playable scenes of the other collections, each once', () => {
    const others = new Set([...DEFAULT_COLLECTION.scenes, ...BACKROOMS.scenes]);
    for (const id of S3RL.scenes) {
      expect(others.has(id), id).toBe(true);
      expect(sceneOf(id).playable, id).toBe(true);
    }
    expect(new Set(S3RL.scenes).size).toBe(S3RL.scenes.length);
    for (const id of [S3RL.opening, S3RL.breakdown]) expect(others.has(id!)).toBe(true);
    // Mostly the default collection, with one or two Backrooms scenes.
    const fromBackrooms = S3RL.scenes.filter((id) => BACKROOMS.scenes.includes(id));
    expect(fromBackrooms.length).toBeGreaterThanOrEqual(1);
    expect(fromBackrooms.length).toBeLessThanOrEqual(2);
    expect(S3RL.scenes.length).toBeGreaterThanOrEqual(8);
  });

  it('grades through a deep blue / violet palette, dark at the bottom of the ramp', () => {
    expect(S3RL.style.palette).toBe(S3RL_PALETTE);
    expect(Object.keys(S3RL_PALETTE).sort()).toEqual(Object.keys(PALETTE).sort());
    const ramp = ['night', 'deep', 'ultramarine', 'periwinkle'] as const;
    for (let i = 1; i < ramp.length; i++)
      expect(luma(S3RL_PALETTE[ramp[i]!])).toBeGreaterThan(luma(S3RL_PALETTE[ramp[i - 1]!]));
    for (const key of ['night', 'deep', 'ultramarine'] as const) {
      const [r, g, b] = S3RL_PALETTE[key];
      expect(b, key).toBeGreaterThan(r);
      expect(b, key).toBeGreaterThan(g);
    }
    expect(luma(S3RL_PALETTE.night)).toBeLessThan(0.05);
    expect(S3RL.style.text).toBeDefined();
  });

  it('resolves looks without the Backrooms tape, keeping the shared scenes as they are', () => {
    expect(resolveLook(S3RL, 'city')).toEqual({ ...LOOKS.city, ...S3RL.style.look });
    for (const id of S3RL.scenes) expect(resolveLook(S3RL, id).vhs ?? 0, id).toBe(0);
    expect(resolveLook(S3RL, 'doorway')).toEqual(LOOKS.doorway);
  });

  it('edits on hard cuts with a slow hold of seconds, a warp on rises, and only known kinds', () => {
    expect(S3RL.editing).toBe(S3RL_EDITING);
    expect(() => validateEditing('s3rl', S3RL_EDITING, isKnownKind)).not.toThrow();
    expect(S3RL_EDITING.hard).toBeGreaterThanOrEqual(0.8);
    expect(S3RL_EDITING.loop).toBeUndefined();
    expect(S3RL_EDITING.calmHold![1]).toBeLessThanOrEqual(6);
    expect(S3RL.voice!.cards.length).toBeGreaterThan(0);
  });

  it('only this collection has speakers', () => {
    expect(S3RL.speakers).toBe(SPEAKER_PLAN);
    expect(DEFAULT_COLLECTION.speakers).toBeUndefined();
    expect(BACKROOMS.speakers).toBeUndefined();
  });
});

const loud = (i: number, patch: Partial<SpeakersInput> = {}): SpeakersInput => ({
  seed: 7,
  shotIndex: i,
  scene: 'city',
  section: 'drive',
  onBeat: true,
  hard: true,
  prev: true,
  ...patch,
});

describe('speakersVisible on soft changes', () => {
  it('holds through a dissolve or glitch: they leave and return only on a hard cut', () => {
    const first = SPEAKER_PLAN.openingShots;
    for (let i = first; i < first + 200; i++) {
      for (const prev of [true, false]) {
        expect(speakersVisible(loud(i, { prev, hard: false }))).toBe(prev);
      }
    }
  });

  it('enters a calm section or a break on the first hard cut, not on a dissolve into it', () => {
    const at = SPEAKER_PLAN.openingShots + 3;
    for (const section of ['break', 'calm', 'silence']) {
      expect(speakersVisible(loud(at, { section, prev: true, hard: false })), section).toBe(true);
      expect(speakersVisible(loud(at, { section, prev: true, hard: true })), section).toBe(false);
    }
  });

  it('still hides on the opening and on sequence cards, whatever the transition', () => {
    expect(speakersVisible(loud(0, { prev: true, hard: false }))).toBe(false);
    for (const scene of ['title', 'black', 'endcard'] as const) {
      expect(speakersVisible(loud(SPEAKER_PLAN.openingShots + 3, { scene, hard: false }))).toBe(
        false,
      );
    }
  });
});

describe('speakers visibility', () => {
  const first = SPEAKER_PLAN.openingShots;

  it('is hidden in the opening sequence, then shown', () => {
    for (let i = 0; i < first; i++) expect(speakersVisible(loud(i, { prev: true }))).toBe(false);
    expect(speakersVisible(loud(first, { prev: false }))).toBe(true);
  });

  it('is hidden in the breakdown, the calm section, silence and on sequence cards', () => {
    const hidden: Section[] = ['break', 'calm', 'silence'];
    for (const section of hidden)
      expect(speakersVisible(loud(first + 3, { section, prev: true })), section).toBe(false);
    for (const scene of ['endcard', 'black', 'title', 'whiteout'] as const)
      expect(speakersVisible(loud(first + 3, { scene, prev: true })), scene).toBe(false);
    for (const section of ['build', 'drive'] as const)
      expect(speakersVisible(loud(first + 3, { section, prev: false })), section).toBe(true);
  });

  it('is deterministic for a seed and varies the absences between seeds', () => {
    const run = (seed: number): boolean[] =>
      Array.from({ length: 200 }, (_, i) => speakerAbsent(seed, i));
    expect(run(3)).toEqual(run(3));
    const seeds = new Set(Array.from({ length: 12 }, (_, s) => run(s).join('')));
    expect(seeds.size).toBeGreaterThan(6);
  });

  it('keeps the speakers on 80–95% of the shots and leaves and returns', () => {
    for (let seed = 0; seed < 30; seed++) {
      let prev = false;
      let on = 0;
      let flips = 0;
      const total = 600;
      for (let i = first; i < first + total; i++) {
        const v = speakersVisible(loud(i, { seed, prev }));
        if (v !== prev) flips += 1;
        if (v) on += 1;
        prev = v;
      }
      expect(on / total, `seed ${String(seed)}`).toBeGreaterThanOrEqual(0.8);
      expect(on / total, `seed ${String(seed)}`).toBeLessThanOrEqual(0.95);
      expect(flips).toBeGreaterThan(2);
    }
  });

  it('changes only on a cut aligned with a beat', () => {
    // Off the beat the previous state holds, both ways.
    let held = 0;
    for (let seed = 0; seed < 10; seed++) {
      for (let i = first; i < first + 200; i++) {
        for (const prev of [true, false]) {
          const free = speakersVisible(loud(i, { seed, prev, onBeat: false }));
          expect(free).toBe(prev);
          if (speakersVisible(loud(i, { seed, prev, onBeat: true })) !== prev) held += 1;
        }
      }
    }
    expect(held).toBeGreaterThan(0);
    // A stream with beat-aligned cuts only flips where the cut is on the beat.
    let prev = true;
    for (let i = first; i < first + 400; i++) {
      const onBeat = i % 3 === 0;
      const v = speakersVisible(loud(i, { prev, onBeat }));
      if (v !== prev) expect(onBeat).toBe(true);
      prev = v;
    }
  });

  it('describes a plan whose absence window always fits its block', () => {
    const { block, lead, absent } = SPEAKER_PLAN;
    expect(lead + absent[1]).toBeLessThanOrEqual(block);
    expect(absent[0]).toBeGreaterThan(0);
    expect(1 - absent[1] / block).toBeGreaterThanOrEqual(0.8);
    expect(1 - absent[0] / block).toBeLessThanOrEqual(0.95);
  });
});
