// The Backrooms collection driven through the real director: its pool, opening, breakdown, text, grammar and loop.
import { describe, expect, it } from 'vitest';
import type { Analysis, Section } from '../engine/audio';
import { BACKROOMS, DEFAULT_COLLECTION } from './collections';
import { BACKROOMS_VOICE } from './backrooms';
import { Director, type Direction } from '../engine/director';
import { sceneOf } from './scenes';

const INTENSITY: Record<Section, number> = {
  silence: 0,
  calm: 0.25,
  build: 0.5,
  drive: 0.85,
  break: 0.2,
};

/** A steady 160 BPM song (the reference's tempo): frames at 60 fps with beat and 8th ticks. */
class Clock {
  time = 0;
  beatIndex = 0;
  private phase = 0;

  frame(section: Section, patch: Partial<Analysis> = {}): Analysis {
    const dt = 1 / 60;
    this.time += dt;
    const before = this.phase;
    this.phase += dt / 0.375;
    let beat = false;
    let eighth = false;
    if (this.phase >= 1) {
      this.phase -= 1;
      this.beatIndex += 1;
      beat = true;
      eighth = true;
    } else if (before < 0.5 && this.phase >= 0.5) eighth = true;
    return {
      time: this.time,
      dt,
      bands: new Float32Array(48),
      bass: 0.5,
      mid: 0.5,
      high: 0.5,
      level: 0.5,
      kick: beat ? 0.9 : 0.2,
      snare: 0,
      hat: 0,
      accent: beat ? 0.9 : 0,
      beat,
      eighth,
      beatPhase: this.phase,
      beatIndex: this.beatIndex,
      beatInBar: this.beatIndex % 4,
      bpm: 160,
      confidence: 0.9,
      energy: 1,
      section,
      sectionAge: 0,
      silent: section === 'silence',
      intensity: INTENSITY[section],
      trend: 0,
      brightness: 0.5,
      onsetRate: 2,
      novelty: 0,
      boundary: false,
      ...patch,
    };
  }
}

function play(d: Director, clock: Clock, section: Section, seconds: number): Direction[] {
  const out: Direction[] = [];
  for (let i = 0; i < seconds * 60; i++) out.push(d.update(clock.frame(section)));
  return out;
}

const cuts = (out: Direction[]): Direction[] => out.filter((x) => x.cut);

/** A track in the Backrooms collection: silence, the title, then the given sections in turn. */
function track(seed: number, parts: [Section, number][]): Direction[] {
  const d = new Director(seed, BACKROOMS);
  const clock = new Clock();
  play(d, clock, 'silence', 1);
  d.setTrack('Looping the Rooms', 'Larping Tombstone');
  return parts.flatMap(([section, seconds]) => play(d, clock, section, seconds));
}

describe('Backrooms in the director', () => {
  it('opens on black, the rooms, then title cards', () => {
    const out = track(1, [['drive', 12]]);
    expect(
      cuts(out)
        .slice(0, 5)
        .map((x) => x.shot.scene),
    ).toEqual(['black', 'rooms', 'title', 'rooms', 'title']);
    // The establishing shot fades in on the collection's fade, a crossfade.
    expect(cuts(out)[1]!.transition.kind).toBe('crossfade');
  });

  it('picks only from its pool, besides the sequence scenes', () => {
    for (const seed of [1, 2, 3]) {
      const out = track(seed, [
        ['calm', 40],
        ['build', 30],
        ['drive', 60],
        ['calm', 30],
      ]);
      for (const x of cuts(out)) {
        const scene = x.shot.scene;
        if (sceneOf(scene).playable) expect(BACKROOMS.scenes).toContain(scene);
      }
    }
  });

  it('edits only with cuts, crossfades, dips and stutters', () => {
    const kinds = new Set<string>();
    for (const seed of [4, 5, 6]) {
      const out = track(seed, [
        ['calm', 60],
        ['build', 40],
        ['drive', 40],
        ['calm', 40],
      ]);
      for (const x of cuts(out)) kinds.add(x.transition.kind);
    }
    expect([...kinds].every((k) => ['cut', 'crossfade', 'dip', 'stutter'].includes(k))).toBe(true);
    // Calm passages do use the crossfade and the dip.
    expect(kinds.has('crossfade')).toBe(true);
    expect(kinds.has('dip')).toBe(true);
  });

  it('opens a breakdown on lines typed on black through dips, then the doorway with its word stuttering', () => {
    const out = cuts(
      track(7, [
        ['drive', 20],
        ['break', 16],
      ]),
    );
    const first = out.findIndex((x) => x.shot.scene === 'black' && x.shot.text?.kind === 'caption');
    expect(first).toBeGreaterThan(0);
    const lines = out.slice(first, first + 6);
    expect(lines.map((x) => x.shot.scene)).toEqual(Array(6).fill('black'));
    expect(lines.every((x) => x.transition.kind === 'dip')).toBe(true);
    for (const x of lines) {
      expect(x.shot.text).toMatchObject({ kind: 'caption', typed: true });
      if (x.shot.text?.kind === 'caption')
        expect(BACKROOMS_VOICE.captions).toContain(x.shot.text.text);
    }
    const door = out[first + 6]!;
    expect(door.shot.scene).toBe('doorway');
    expect(door.shot.text).toMatchObject({ kind: 'caption', typed: true, stutter: true });
  });

  it('carries the camcorder display on tape and the voice on caption scenes', () => {
    const lines = new Set(BACKROOMS_VOICE.captions);
    let osd = 0;
    let captions = 0;
    for (const seed of [8, 9, 10, 11]) {
      const out = track(seed, [
        ['calm', 90],
        ['build', 60],
      ]);
      for (const x of cuts(out)) {
        const text = x.shot.text;
        if (x.shot.scene === 'tape') {
          expect(text).toMatchObject({ kind: 'osd' });
          if (text?.kind === 'osd') expect(text.date).toMatch(/^[A-Z]{3}\. \d{2} 19\d{2}$/);
          osd++;
        }
        if (text?.kind === 'caption' && !text.stutter) {
          expect(lines.has(text.text)).toBe(true);
          captions++;
        }
      }
    }
    expect(osd).toBeGreaterThan(0);
    expect(captions).toBeGreaterThan(0);
  });

  it('loops: four shots of a beat each, replayed identically, when it is loud', () => {
    let found = 0;
    for (const seed of [12, 13, 14, 15, 16, 17]) {
      const out = cuts(track(seed, [['drive', 150]]));
      for (let i = 0; i + 12 <= out.length; i++) {
        const run = out.slice(i, i + 12).map((x) => x.shot);
        const key = (s: (typeof run)[number]): string =>
          `${s.scene}|${String(s.variant)}|${String(s.seed)}`;
        const cycle = run.slice(0, 4).map(key);
        if (new Set(cycle).size !== 4) continue;
        if (!run.every((s, k) => key(s) === cycle[k % 4])) continue;
        // One beat apart (0.375 s at 160 BPM), every cut hard.
        for (let k = 1; k < run.length; k++)
          expect(run[k]!.start - run[k - 1]!.start).toBeCloseTo(0.375, 1);
        expect(out.slice(i, i + 12).every((x) => x.transition.kind === 'cut')).toBe(true);
        found++;
        i += 11;
      }
    }
    expect(found).toBeGreaterThan(0);
  });

  it('never loops in the default collection', () => {
    const d = new Director(12, DEFAULT_COLLECTION);
    const clock = new Clock();
    play(d, clock, 'silence', 1);
    d.setTrack('Looping the Rooms', 'Larping Tombstone');
    const out = cuts(play(d, clock, 'drive', 150)).map((x) => x.shot);
    for (let i = 1; i < out.length; i++) {
      const same =
        out[i]!.scene === out[i - 1]!.scene &&
        out[i]!.variant === out[i - 1]!.variant &&
        out[i]!.seed === out[i - 1]!.seed;
      expect(same).toBe(false);
    }
  });

  it('is deterministic for a seed and a track', () => {
    const a = cuts(track(21, [['drive', 60]])).map((x) => [
      x.shot.scene,
      x.shot.variant,
      x.transition.kind,
    ]);
    const b = cuts(track(21, [['drive', 60]])).map((x) => [
      x.shot.scene,
      x.shot.variant,
      x.transition.kind,
    ]);
    expect(a).toEqual(b);
  });

  it('switches collection live: the next picks come from the new pool and a lock is dropped', () => {
    const d = new Director(3);
    const clock = new Clock();
    play(d, clock, 'silence', 1);
    d.setTrack('A', 'B');
    play(d, clock, 'drive', 20);
    d.event({ type: 'lock', scene: 'mech' });
    d.setCollection(BACKROOMS);
    expect(d.collectionId).toBe('backrooms');
    const out = cuts(play(d, clock, 'drive', 30));
    expect(out.length).toBeGreaterThan(2);
    for (const x of out.slice(1)) expect(BACKROOMS.scenes).toContain(x.shot.scene);
  });
});
