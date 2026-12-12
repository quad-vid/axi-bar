import { describe, expect, it } from 'vitest';
import type { Analysis, Section } from './audio';
import {
  boundaryTransition,
  Director,
  FATIGUE_LIMIT,
  shotBeats,
  type Direction,
  type ShotFx,
} from './director';
import { BACKROOMS, DEFAULT_COLLECTION, S3RL, type Collection } from '../content/collections';
import { PLAYABLE, PROFILES, type SceneId } from '../content/scenes';

/** Intensity the analyzer reports in each section of the fake song. */
const INTENSITY: Record<Section, number> = {
  silence: 0,
  calm: 0.3,
  build: 0.6,
  drive: 0.85,
  break: 0.2,
};

/** A steady 150 BPM song: frames at 60 fps with beat and 8th ticks, in the given section. */
class Clock {
  time = 0;
  beatIndex = 0;
  private phase = 0;

  frame(section: Section, patch: Partial<Analysis> = {}): Analysis {
    const dt = 1 / 60;
    this.time += dt;
    const before = this.phase;
    this.phase += dt / 0.4;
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
      bpm: 150,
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

function play(
  d: Director,
  clock: Clock,
  section: Section,
  seconds: number,
  patch?: Partial<Analysis>,
): Direction[] {
  const out: Direction[] = [];
  for (let i = 0; i < seconds * 60; i++) out.push(d.update(clock.frame(section, patch)));
  return out;
}

const cuts = (out: Direction[]): Direction[] => out.filter((x) => x.cut);
const scenes = (out: Direction[]): SceneId[] => cuts(out).map((x) => x.shot.scene);

describe('Director', () => {
  it('opens a track on black, a slow shot, then numbered title cards on alternating sides', () => {
    const d = new Director(1);
    const clock = new Clock();
    play(d, clock, 'silence', 1);
    d.setTrack('Insanity to Chariot', 'Blue Cort');
    const out = play(d, clock, 'drive', 12);
    const opening = cuts(out).slice(0, 5);
    expect(opening.map((x) => x.shot.scene)).toEqual(['black', 'mech', 'title', 'mech', 'title']);
    const cards = opening.filter((x) => x.shot.text?.kind === 'card').map((x) => x.shot.text);
    expect(cards).toMatchObject([
      { kind: 'card', word: 'Chariot', index: '1', align: 'right' },
      { kind: 'card', word: 'Chariot', index: '2', align: 'left' },
    ]);
  });

  it('holds ordinary drive shots for at least four beats and cuts on beats', () => {
    const d = new Director(2);
    const clock = new Clock();
    play(d, clock, 'drive', 10);
    let previous = d.update(clock.frame('drive')).shot;
    let count = 0;
    for (let i = 0; i < 30 * 60; i++) {
      const frame = clock.frame('drive');
      const x = d.update(frame);
      if (!x.cut) continue;
      if (count > 0) expect(x.shot.start - previous.start).toBeGreaterThanOrEqual(1.59);
      expect(frame.beat).toBe(true);
      expect(x.shot.scene).not.toBe(previous.scene);
      previous = x.shot;
      count++;
    }
    expect(count).toBeGreaterThan(4);
  });

  it('eases into a framing accent inside the same shot, even while Guard is busy', () => {
    const d = new Director(13);
    const clock = new Clock();
    d.event({ type: 'lock', scene: 'city' });
    const quiet = { kick: 0, accent: 0, beat: false, eighth: false };
    const before = d.update(clock.frame('drive', quiet));
    const hit = d.update(clock.frame('drive', { ...quiet, eighth: true, accent: 1 }), true);
    const after = d.update(clock.frame('drive', quiet), true);
    const settled = play(d, clock, 'drive', 0.7, quiet).at(-1)!;
    for (const x of [hit, after, settled]) {
      expect(x.cut).toBe(false);
      expect(x.shot).toBe(before.shot);
    }
    expect(after.punch).toBeGreaterThan(hit.punch);
    expect(settled.punch).toBeLessThan(after.punch / 4);
    d.event({ type: 'next' });
    const next = d.update(clock.frame('drive', quiet), true);
    expect(next.cut).toBe(true);
    expect(next.transition.kind).toBe('cut');
    expect(next.shot.start).toBeGreaterThan(before.shot.start);
    expect(next.shot.serial).not.toBe(before.shot.serial);
    expect(next.shot.scene).toBe('city');
  });

  it('uses Grid for already-due mid-energy phrase cuts, retaining Mosaic on other downbeats', () => {
    const observed = new Set<string>();
    for (const offset of [0, 4]) {
      const d = new Director(14);
      const clock = new Clock();
      clock.beatIndex = offset;
      const opening: Direction[] = [];
      for (let i = 0; i < 24 * 60; i++) {
        const f = clock.frame('build', { intensity: 0.5 });
        const x = d.update(f);
        if (!x.cut) continue;
        if (opening.length < 5) {
          opening.push(x);
          continue;
        }
        expect(f.beat && f.beatInBar === 0).toBe(true);
        // Grid only on phrase starts; the rest rotate between Mosaic and a short dissolve.
        if (x.transition.kind === 'grid') expect(f.beatIndex % 8).toBe(0);
        expect(['grid', 'mosaic', 'dissolve']).toContain(x.transition.kind);
        expect(x.transition.seconds).toBeCloseTo(0.8);
        observed.add(x.transition.kind);
      }
      expect(opening.map((x) => x.shot.scene)).toEqual(['black', 'mech', 'title', 'mech', 'title']);
      expect(opening[1]?.transition.kind).toBe('dissolve');
      expect(opening.every((x) => !['grid', 'mosaic'].includes(x.transition.kind))).toBe(true);
      const drive = d.update(clock.frame('drive'), true);
      expect(drive.cut).toBe(true);
      expect(drive.transition.kind).toBe('cut');
    }
    expect(observed.has('grid')).toBe(true);
    expect(observed.has('mosaic')).toBe(true);
  });

  describe('transition rotation', () => {
    /** Every cut of a long song that mixes calm and mid-energy passages with falling boundaries. */
    function song(seed: number, seconds = 360): { d: Direction; beatIndex: number }[] {
      const d = new Director(seed);
      const clock = new Clock();
      const out: { d: Direction; beatIndex: number }[] = [];
      for (let i = 0; i < seconds * 60; i++) {
        const t = i / 60;
        const calm = Math.floor(t / 90) % 2 === 1;
        const f = clock.frame(calm ? 'calm' : 'build', {
          intensity: calm ? 0.2 : 0.5,
          trend: -0.1,
          boundary: i % (60 * 23) === 600,
        });
        const x = d.update(f);
        if (x.cut) out.push({ d: x, beatIndex: f.beatIndex });
      }
      return out;
    }
    const kindsOf = (cuts: { d: Direction }[]): string[] =>
      cuts.map((c) => c.d.transition.kind).filter((k) => k !== 'cut');

    it('never picks the same non-cut kind twice in a row', () => {
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const kinds = kindsOf(song(seed));
        expect(kinds.length).toBeGreaterThan(10);
        kinds.forEach((k, i) => {
          if (i > 0) expect(k, `seed ${seed} #${i}`).not.toBe(kinds[i - 1]);
        });
      }
    });

    it('uses Grid on about one in three phrase changes, only on phrase starts', () => {
      let grid = 0;
      let phrase = 0;
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const cuts = song(seed).slice(5);
        for (const c of cuts) {
          if (c.beatIndex % 8 === 0 && c.d.transition.kind !== 'cut') {
            phrase += 1;
            if (c.d.transition.kind === 'grid') grid += 1;
          }
        }
      }
      expect(phrase).toBeGreaterThan(40);
      expect(grid / phrase).toBeGreaterThan(0.2);
      expect(grid / phrase).toBeLessThan(0.45);
    });

    it('rotates the pure boundary choice away from the kind to avoid', () => {
      const a = new Clock().frame('build', { bpm: 150 });
      const kind = (trend: number, e: number, avoid?: string): string =>
        boundaryTransition({ ...a, trend }, e, true, avoid).kind;
      expect(kind(-0.1, 0.5, 'grid')).toBe('dissolve');
      expect(kind(-0.1, 0.5, 'dissolve')).toBe('grid');
      expect(kind(-0.1, 0.3, 'dissolve')).toBe('cut');
      expect(kind(0.1, 0.5, 'glitch')).toBe('cut');
      expect(kind(0.1, 0.5, 'grid')).toBe('glitch');
    });
  });

  it('holds calm shots much longer than drive shots', () => {
    const calm = cuts(play(new Director(3), new Clock(), 'calm', 40)).length;
    const drive = cuts(play(new Director(3), new Clock(), 'drive', 40)).length;
    expect(drive).toBeGreaterThan(calm + 3);
  });

  it('opens a breakdown on the white card with the spelled-out word', () => {
    const d = new Director(4);
    const clock = new Clock();
    d.setTrack('Insanity to Chariot', 'Blue Cort');
    play(d, clock, 'drive', 15);
    const out = play(d, clock, 'break', 4);
    const first = cuts(out)[0]!;
    expect(first.shot.scene).toBe('whiteout');
    expect(first.shot.text).toEqual({ kind: 'word', text: 'I n s a n i t y', typed: true });
  });

  it('ends a long play on the end card, then black', () => {
    const d = new Director(5);
    const clock = new Clock();
    d.setTrack('Insanity to Chariot', 'Blue Cort');
    play(d, clock, 'silence', 1);
    play(d, clock, 'drive', 25);
    const out = play(d, clock, 'silence', 6);
    expect(scenes(out)).toEqual(['endcard', 'black']);
    expect(cuts(out)[0]!.shot.text).toEqual({ kind: 'end', text: 'Insanity  to  Chariot' });
  });

  it('a short burst of sound before silence goes straight to black', () => {
    const d = new Director(6);
    const clock = new Clock();
    play(d, clock, 'silence', 1);
    play(d, clock, 'calm', 3);
    expect(scenes(play(d, clock, 'silence', 2))).toEqual(['black']);
  });

  it('a workspace switch cuts to a title card numbered with the workspace, with a flash', () => {
    const d = new Director(7);
    const clock = new Clock();
    d.setTrack('Insanity to Chariot', 'Blue Cort');
    play(d, clock, 'drive', 15);
    d.event({ type: 'workspace', name: '3' });
    const x = d.update(clock.frame('drive'));
    expect(x.cut).toBe(true);
    expect(x.flash).toBe(1);
    expect(x.shot.text).toMatchObject({ kind: 'card', word: 'Chariot', index: '3' });
  });

  it('names the focused app on the smoke HUD', () => {
    const d = new Director(8);
    const clock = new Clock();
    d.setTrack('Song', 'Band');
    d.event({ type: 'focus', process: 'chrome.exe' });
    d.event({ type: 'lock', scene: 'smoke' });
    const out = play(d, clock, 'drive', 4);
    const hud = cuts(out).find((x) => x.shot.text?.kind === 'hud');
    expect(hud?.shot.text).toMatchObject({
      kind: 'hud',
      text: expect.stringMatching(/^Last mutation:CHROME-[A-Z]{4}-\d{3}$/) as string,
    });
  });

  it('locks to one scene, and next / flash commands act at once', () => {
    const d = new Director(9);
    const clock = new Clock();
    play(d, clock, 'drive', 5);
    d.event({ type: 'lock', scene: 'city' });
    const out = play(d, clock, 'drive', 10);
    expect(new Set(scenes(out).slice(1))).toEqual(new Set(['city']));
    d.event({ type: 'next' });
    expect(d.update(clock.frame('drive')).cut).toBe(true);
    d.event({ type: 'flash' });
    expect(d.update(clock.frame('drive')).flash).toBe(1);
    d.event({ type: 'lock', scene: null });
    const free = play(d, clock, 'drive', 10);
    expect(new Set(scenes(free)).size).toBeGreaterThan(1);
  });

  it('without a trusted tempo, cuts on time and strong onsets', () => {
    const d = new Director(10);
    const clock = new Clock();
    const out = play(d, clock, 'drive', 20, { confidence: 0.1 });
    const n = cuts(out).length;
    expect(n).toBeGreaterThan(5);
    expect(n).toBeLessThan(13);
    const ordinary = cuts(out).slice(5);
    for (let i = 1; i < ordinary.length; i++) {
      expect(ordinary[i]!.shot.start - ordinary[i - 1]!.shot.start).toBeGreaterThanOrEqual(2.39);
    }
  });

  it('only plays scenes it knows', () => {
    const d = new Director(11);
    const clock = new Clock();
    const all = new Set<SceneId>();
    for (const section of ['calm', 'build', 'drive', 'break'] as const) {
      for (const s of scenes(play(d, clock, section, 20))) all.add(s);
    }
    for (const s of all) expect([...PLAYABLE, 'whiteout', 'title', 'black']).toContain(s);
  });

  it('plays the flower, mostly in calm passages and breakdowns', () => {
    const d = new Director(12);
    const clock = new Clock();
    d.event({ type: 'lock', scene: 'bloom' });
    expect(cuts(play(d, clock, 'break', 4))[0]!.shot.scene).toBe('bloom');
    d.event({ type: 'lock', scene: null });
    expect(scenes(play(d, clock, 'calm', 120))).toContain('bloom');
  });

  it('gives each preset its own text', () => {
    const d = new Director(21);
    const clock = new Clock();
    d.setTrack('Insanity to Chariot', 'Blue Cort');
    d.event({ type: 'focus', process: 'Code.exe' });
    d.event({ type: 'desk', workspace: '2', windows: 3 });
    const texts = (scene: SceneId) => {
      d.event({ type: 'lock', scene });
      return cuts(play(d, clock, 'drive', 6)).map((x) => x.shot);
    };
    expect(texts('truss')[0]!.text).toEqual({ kind: 'vertical', text: 'CHARIOT' });
    expect(texts('rain')[0]!.text).toEqual({ kind: 'word', text: 'c h a r i o t' });
    const huds = [...texts('city'), ...texts('smoke')].map(
      (s) => (s.text as { text: string }).text,
    );
    expect(huds).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Last mutation:CODE-[A-Z]{4}-\d{3}$/),
        'Tempo:150-LOCK-90',
        expect.stringMatching(/^Section:DRIVE-\d{4}$/),
        'Workspace:2-WINDOWS-3',
      ]),
    );
    const mech = texts('mech');
    expect(mech.some((s) => s.text?.kind === 'subtitle')).toBe(true);
    expect(mech.some((s) => s.extras.some((e) => e.kind === 'mini'))).toBe(true);
    const ghosts = new Set(texts('crt').map((s) => (s.text as { text: string }).text));
    expect(ghosts).toEqual(new Set(['Blue Cort', 'Chariot']));
  });

  it('animates only machine text and the break word; the rest cuts in whole', () => {
    const d = new Director(22);
    const clock = new Clock();
    d.setTrack('Insanity to Chariot', 'Blue Cort');
    const first = (scene: SceneId) => {
      d.event({ type: 'lock', scene });
      return cuts(play(d, clock, 'drive', 8))
        .map((x) => x.shot.text)
        .find((t) => t !== null);
    };
    expect(first('city')?.typed).toBe(true);
    expect(first('gauge')?.typed).toBe(true);
    expect(first('mech')?.typed).toBeFalsy();
    expect(first('truss')?.typed).toBeFalsy();
    expect(first('crt')?.typed).toBeFalsy();
  });

  it('knows how long each shot will last, from the beats and the tempo', () => {
    const d = new Director(23);
    const clock = new Clock();
    play(d, clock, 'drive', 6);
    const shots = cuts(play(d, clock, 'drive', 20)).map((x) => x.shot);
    expect(shots.length).toBeGreaterThan(0);
    // At 150 BPM ordinary drive shots last at least one bar of whole beats (0.4 s each).
    for (const shot of shots) {
      expect(shot.duration).toBeGreaterThanOrEqual(1.6);
      expect(Math.abs(shot.duration / 0.4 - Math.round(shot.duration / 0.4))).toBeLessThan(1e-6);
    }
  });

  it('maps editing energy to shot lengths in powers of two', () => {
    const fixed = (r: number) => () => r;
    expect(shotBeats(0, fixed(0.5))).toBe(32);
    expect(shotBeats(0.2, fixed(0.5))).toBe(16);
    expect(shotBeats(0.5, fixed(0.5))).toBe(8);
    expect(shotBeats(1, fixed(0.5))).toBe(4);
    expect(shotBeats(0.5, fixed(0.1))).toBe(4);
    expect(shotBeats(0.5, fixed(0.9))).toBe(16);
    expect(shotBeats(0.95, fixed(0.1))).toBe(4);
  });

  it('holds calm passages for seconds and dissolves between them, with a still camera', () => {
    const d = new Director(30);
    const clock = new Clock();
    play(d, clock, 'calm', 20, { intensity: 0.15 });
    const out = play(d, clock, 'calm', 60, { intensity: 0.15 });
    const list = cuts(out);
    expect(list.length).toBeGreaterThan(2);
    for (let i = 1; i < list.length; i++) {
      expect(list[i]!.shot.start - list[i - 1]!.shot.start).toBeGreaterThanOrEqual(6);
    }
    // Soft arrivals only, and (S1) never the same kind twice: dissolves alternate with mosaics and the occasional Grid.
    expect(list.every((x) => ['dissolve', 'mosaic', 'grid'].includes(x.transition.kind))).toBe(
      true,
    );
    list.forEach((x, i) => {
      if (i > 0) expect(x.transition.kind).not.toBe(list[i - 1]!.transition.kind);
    });
    expect(list.some((x) => x.transition.kind === 'dissolve')).toBe(true);
    expect(list.every((x) => x.transition.seconds >= 1.2 && x.transition.seconds <= 4)).toBe(true);
    expect(out.every((x) => x.flash === 0)).toBe(true);
    expect(Math.max(...out.map((x) => x.punch))).toBeLessThan(0.05);
    expect(list.every((x) => x.shot.pace < 0.5)).toBe(true);
    // Mood is weighted, not a hard exclusion of every brighter scene.
    const mean = list.reduce((s, x) => s + PROFILES[x.shot.scene].energy, 0) / list.length;
    expect(mean).toBeLessThanOrEqual(0.5);
  });

  it('cuts loud passages hard, on the beat, with energetic scenes', () => {
    const d = new Director(31);
    const clock = new Clock();
    play(d, clock, 'drive', 10, { intensity: 0.95 });
    const list = cuts(play(d, clock, 'drive', 20, { intensity: 0.95 }));
    expect(list.every((x) => x.transition.kind === 'cut')).toBe(true);
    const mean = list.reduce((s, x) => s + PROFILES[x.shot.scene].energy, 0) / list.length;
    expect(mean).toBeGreaterThan(0.6);
  });

  it('takes a respite after a long drive, then comes back', () => {
    const d = new Director(32);
    const clock = new Clock();
    // Fatigue builds at (intensity - 0.5) per second.
    // Enough to build it, wait for a phrase downbeat, rest 8 bars (12.8 s at 150 BPM) and come back.
    const seconds = FATIGUE_LIMIT / 0.45 + 30;
    const out = play(d, clock, 'drive', seconds, { intensity: 0.95 });
    const calm = out.findIndex((x) => x.energy <= 0.22);
    expect(calm).toBeGreaterThan(0);
    const respite = out.slice(calm);
    const back = respite.findIndex((x) => x.energy > 0.5);
    expect(back).toBeGreaterThan(60 * 8);
    const during = cuts(respite.slice(0, back));
    expect(during[0]?.transition.kind).toBe('dissolve');
  });

  it('cuts on the first downbeat of a new part of the song', () => {
    const d = new Director(33);
    const clock = new Clock();
    play(d, clock, 'calm', 20, { intensity: 0.15 });
    let fired = false;
    let cutAt = -1;
    for (let i = 0; i < 120 && cutAt < 0; i++) {
      const f = clock.frame('calm', { intensity: 0.15, boundary: !fired, trend: -0.1 });
      fired = true;
      const x = d.update(f);
      if (x.cut) cutAt = i;
    }
    expect(cutAt).toBeGreaterThanOrEqual(0);
    expect(cutAt).toBeLessThan(60 * 1.7);
  });

  describe('glitch', () => {
    /** Plays steady, fires one boundary at the given intensity and trend, and returns the cuts that follow. */
    function afterBoundary(
      intensity: number,
      trend: number,
      bpm = 150,
      boundary = true,
    ): Direction[] {
      const d = new Director(40);
      const clock = new Clock();
      play(d, clock, 'build', 20, { intensity, trend: 0 });
      const out: Direction[] = [];
      for (let i = 0; i < 60 * 4; i++) {
        out.push(
          d.update(clock.frame('build', { intensity, trend, bpm, boundary: boundary && i === 0 })),
        );
      }
      return cuts(out);
    }
    const glitches = (list: Direction[]): Direction[] =>
      list.filter((x) => x.transition.kind === 'glitch');

    it('picks glitch for a rising boundary at mid energy, one beat clamped to 0.25..0.6 s', () => {
      const g = glitches(afterBoundary(0.5, 0.1));
      expect(g.length).toBeGreaterThan(0);
      // 150 BPM: one beat is 0.4 s.
      expect(g[0]!.transition.seconds).toBeCloseTo(0.4);
      expect(g[0]!.transition.easing).toBe('linear');
      // Slow tempo clamps to 0.6 s, a fast one to 0.25 s.
      expect(glitches(afterBoundary(0.5, 0.1, 60))[0]!.transition.seconds).toBeCloseTo(0.6);
      expect(glitches(afterBoundary(0.5, 0.1, 400))[0]!.transition.seconds).toBeCloseTo(0.25);
    });

    it('covers the 0.4..0.6 range and nothing outside it', () => {
      expect(glitches(afterBoundary(0.4, 0.1)).length).toBeGreaterThan(0);
      expect(glitches(afterBoundary(0.55, 0.1)).length).toBeGreaterThan(0);
      expect(glitches(afterBoundary(0.35, 0.1))).toHaveLength(0);
      expect(glitches(afterBoundary(0.7, 0.1))).toHaveLength(0);
    });

    it('chooses the boundary transition by trend and energy (0.6 < e rising is a cut, not a glitch)', () => {
      const a = new Clock().frame('build', { bpm: 150 });
      const kind = (trend: number, e: number): string =>
        boundaryTransition({ ...a, trend }, e).kind;
      expect(kind(0.1, 0.5)).toBe('glitch');
      expect(kind(0.1, 0.6)).toBe('glitch');
      expect(kind(0.1, 0.61)).toBe('cut');
      expect(kind(0.1, 0.75)).toBe('cut');
      expect(kind(0.1, 0.39)).toBe('cut');
      expect(kind(-0.1, 0.3)).toBe('dissolve');
      expect(boundaryTransition({ ...a, trend: -0.1 }, 0.5)).toMatchObject({
        kind: 'grid',
        seconds: 1,
      });
      expect(boundaryTransition({ ...a, trend: -0.1 }, 0.5, false).kind).toBe('dissolve');
      expect(kind(-0.1, 0.75)).toBe('cut');
    });

    it('uses Grid for the soft boundary on the same frame as the rising glitch', () => {
      const soft = afterBoundary(0.5, -0.1)[0]!;
      const rising = afterBoundary(0.5, 0.1)[0]!;
      // The soft side is Grid unless Grid came just before (no repeats), then a dissolve.
      expect(['grid', 'dissolve']).toContain(soft.transition.kind);
      expect(rising.transition.kind).toBe('glitch');
      expect(soft.shot.start).toBe(rising.shot.start);
    });

    it('does not use glitch for a falling boundary, nor without a boundary', () => {
      expect(glitches(afterBoundary(0.5, -0.1))).toHaveLength(0);
      expect(glitches(afterBoundary(0.5, 0.1, 150, false))).toHaveLength(0);
    });
  });

  describe('Guard', () => {
    /** Frames of a steady drive, generated once so two directors can read the same ones. */
    function frames(n: number): Analysis[] {
      const clock = new Clock();
      return Array.from({ length: n }, () => clock.frame('drive', { intensity: 0.95 }));
    }

    it('defers a rhythm cut while busy and lets it through right after', () => {
      const all = frames(60 * 40);
      const free = new Director(50);
      const at = all.findIndex((f, i) => free.update(f).cut && i > 60 * 10);
      expect(at).toBeGreaterThan(0);

      const d = new Director(50);
      for (let i = 0; i < at; i++) d.update(all[i]!);
      // The frame where the cut was due: held back while busy ...
      expect(d.update(all[at]!, true).cut).toBe(false);
      let held = 0;
      for (let i = at + 1; i < at + 30; i++) if (d.update(all[i]!, true).cut) held += 1;
      expect(held).toBe(0);
      // ... and made as soon as the transition is over (the next frame on the grid).
      let j = at + 30;
      let cutAt = -1;
      while (cutAt < 0 && j < at + 200) if (d.update(all[j++]!, false).cut) cutAt = j;
      expect(cutAt).toBeGreaterThan(0);
      expect(cutAt - at).toBeLessThan(60);
    });

    it('does not change a thing when never busy', () => {
      const all = frames(60 * 20);
      const a = new Director(51);
      const b = new Director(51);
      for (const f of all) expect(b.update(f, false)).toEqual(a.update(f));
    });

    describe('a section change while busy', () => {
      /** Plays a section, then changes to another while busy for `busyFrames`; returns the cuts by phase. */
      function change(from: Section, to: Section, busyFrames: number) {
        const d = new Director(53);
        const clock = new Clock();
        play(d, clock, from, 12);
        if (from === 'silence') d.setTrack('Insanity to Chariot', 'Blue Cort');
        const whileBusy: Direction[] = [];
        for (let i = 0; i < busyFrames; i++) whileBusy.push(d.update(clock.frame(to), true));
        const after: Direction[] = [];
        for (let i = 0; i < 60 * 4; i++) after.push(d.update(clock.frame(to), false));
        return { whileBusy, after };
      }

      it('entering a break waits for the transition, then the whiteout comes (not lost)', () => {
        const { whileBusy, after } = change('calm', 'break', 30);
        expect(cuts(whileBusy)).toHaveLength(0);
        expect(scenes(after)[0]).toBe('whiteout');
      });

      it('silence to play waits for the transition, then the opening sequence starts (not lost)', () => {
        const { whileBusy, after } = change('silence', 'calm', 30);
        expect(cuts(whileBusy)).toHaveLength(0);
        expect(scenes(after)[0]).toBe('black');
        expect(scenes(after).length).toBeGreaterThan(0);
      });
    });

    describe('priority events interrupt a transition', () => {
      const warm = (): { d: Director; clock: Clock } => {
        const d = new Director(52);
        const clock = new Clock();
        play(d, clock, 'calm', 12, { intensity: 0.15 });
        return { d, clock };
      };
      const busyCut = (d: Director, clock: Clock, section: Section = 'calm'): boolean => {
        for (let i = 0; i < 4; i++)
          if (d.update(clock.frame(section, { intensity: INTENSITY[section] }), true).cut)
            return true;
        return false;
      };

      it('user next', () => {
        const { d, clock } = warm();
        d.event({ type: 'next' });
        expect(busyCut(d, clock)).toBe(true);
      });

      it('user lock to another scene (and not an unlock)', () => {
        const { d, clock } = warm();
        d.event({ type: 'lock', scene: null });
        expect(busyCut(d, clock)).toBe(false);
        for (let i = 0; i < 60 * 20; i++)
          expect(d.update(clock.frame('calm', { intensity: 0.15 }), true).cut).toBe(false);
        const other = PLAYABLE.find((s) => s !== d.update(clock.frame('calm')).shot.scene)!;
        d.event({ type: 'lock', scene: other });
        let shot: Direction | undefined;
        // A lock does not force a cut by itself; it only stops the Guard from holding the next one back.
        for (let i = 0; i < 60 * 20 && !shot; i++) {
          const x = d.update(clock.frame('calm', { intensity: 0.15 }), true);
          if (x.cut) shot = x;
        }
        expect(shot?.shot.scene).toBe(other);
      });

      it('a workspace change', () => {
        const { d, clock } = warm();
        d.event({ type: 'workspace', name: '2' });
        expect(busyCut(d, clock)).toBe(true);
      });

      it('entering silence', () => {
        const { d, clock } = warm();
        expect(busyCut(d, clock, 'silence')).toBe(true);
      });

      it('entering drive', () => {
        const { d, clock } = warm();
        expect(busyCut(d, clock, 'drive')).toBe(true);
      });
    });
  });

  describe('shot effects', () => {
    interface Tick {
      d: Direction;
      time: number;
      accent: number;
      kick: number;
    }
    function run(
      seed: number,
      section: Section,
      seconds: number,
      patch?: Partial<Analysis>,
      busy = false,
    ): Tick[] {
      const d = new Director(seed);
      const clock = new Clock();
      const out: Tick[] = [];
      for (let i = 0; i < seconds * 60; i++) {
        const f = clock.frame(section, patch);
        out.push({ d: d.update(f, busy), time: f.time, accent: f.accent, kick: f.kick });
      }
      return out;
    }
    interface Span {
      kind: ShotFx['kind'];
      from: number;
      to: number;
      serial: number;
    }
    /** Consecutive frames of one effect inside one shot. */
    function spans(ticks: Tick[]): Span[] {
      const out: Span[] = [];
      let open: Span | null = null;
      ticks.forEach((t, i) => {
        const fx = t.d.fx;
        if (fx && open?.kind === fx.kind && open.serial === t.d.shot.serial) open.to = i;
        else {
          open = fx ? { kind: fx.kind, from: i, to: i, serial: t.d.shot.serial } : null;
          if (open) out.push(open);
        }
      });
      return out;
    }
    const SEEDS = [1, 2, 3, 4, 5, 6];

    it('is null by default and deterministic for a seed', () => {
      const a = run(3, 'drive', 120);
      const b = run(3, 'drive', 120);
      expect(b.map((t) => t.d.fx)).toEqual(a.map((t) => t.d.fx));
      expect(a[0]!.d.fx).toBeNull();
    });

    it('plays all four kinds, occasionally', () => {
      const kinds = new Set<string>();
      for (const seed of SEEDS) {
        const ticks = run(seed, 'build', 300, { intensity: 0.7 });
        for (const s of spans(ticks)) kinds.add(s.kind);
        const on = ticks.filter((t) => t.d.fx).length;
        expect(on / ticks.length, `seed ${seed}`).toBeLessThan(0.25);
      }
      expect(kinds).toEqual(new Set(['kaleido', 'glitch', 'echo', 'radial']));
    });

    it('is gated by energy: none in calm passages', () => {
      for (const seed of SEEDS)
        expect(run(seed, 'calm', 300, { intensity: 0.25 }).every((t) => t.d.fx === null)).toBe(
          true,
        );
    });

    it('starts and ends inside a shot, never on a cut frame nor while a transition runs', () => {
      let seen = 0;
      for (const seed of SEEDS) {
        const ticks = run(seed, 'build', 300, { intensity: 0.55 });
        let transitionEnd = -1;
        ticks.forEach((t, i) => {
          if (t.d.cut) {
            expect(t.d.fx, `cut at ${i}`).toBeNull();
            transitionEnd = t.time + t.d.transition.seconds;
          }
          if (t.d.fx)
            expect(t.time, `seed ${seed} frame ${i}`).toBeGreaterThanOrEqual(transitionEnd);
        });
        for (const s of spans(ticks)) {
          seen += 1;
          // The frame before the next cut carries no effect: it ended inside its shot.
          const next = ticks.findIndex((t, i) => i > s.from && t.d.cut);
          if (s.kind === 'kaleido' || s.kind === 'radial') {
            // Mirror effects only fade in: they hold until a hard cut ends the shot.
            if (next >= 0) {
              expect(s.to, `seed ${seed}`).toBe(next - 1);
              expect(ticks[next]!.d.transition.kind).toBe('cut');
            }
            const amounts = ticks.slice(s.from, s.to + 1).map((t) => t.d.fx!.amount);
            amounts.forEach((v, i) => i > 0 && expect(v).toBeGreaterThanOrEqual(amounts[i - 1]!));
            continue;
          }
          if (next >= 0) expect(s.to, `seed ${seed}`).toBeLessThan(next - 1);
          expect(ticks[s.to + 1]?.d.fx ?? null).toBeNull();
        }
      }
      expect(seen).toBeGreaterThan(5);
    });

    it('never starts while the Guard says a transition is busy', () => {
      expect(run(4, 'build', 120, { intensity: 0.7 }, true).every((t) => t.d.fx === null)).toBe(
        true,
      );
    });

    it('never plays back to back: another kind, and a rest between effects', () => {
      for (const seed of SEEDS) {
        const ticks = run(seed, 'build', 400, { intensity: 0.7 });
        const all = spans(ticks);
        all.forEach((s, i) => {
          if (i === 0) return;
          const prev = all[i - 1]!;
          expect(s.kind, `seed ${seed} #${i}`).not.toBe(prev.kind);
          expect(ticks[s.from]!.time - ticks[prev.to]!.time).toBeGreaterThan(4);
        });
      }
    });

    it('fades in and out, with its layout in range', () => {
      for (const seed of SEEDS) {
        for (const t of run(seed, 'build', 200, { intensity: 0.7 })) {
          const fx = t.d.fx;
          if (!fx) continue;
          expect(fx.amount).toBeGreaterThan(0);
          expect(fx.amount).toBeLessThanOrEqual(1);
          expect(fx.seed).toBeGreaterThanOrEqual(0);
          expect(fx.seed).toBeLessThan(1);
          const max = fx.kind === 'kaleido' ? 2 : fx.kind === 'radial' ? 1 : 3;
          expect(fx.variant).toBeGreaterThanOrEqual(0);
          expect(fx.variant).toBeLessThanOrEqual(max);
        }
      }
      const first = spans(run(2, 'build', 300, { intensity: 0.7 })).find(
        (s) => s.kind !== 'glitch',
      );
      expect(first).toBeDefined();
      const ticks = run(2, 'build', 300, { intensity: 0.7 });
      expect(ticks[first!.from]!.d.fx!.amount).toBeLessThan(0.5);
    });

    it('glitches for a few frames, on a strong hit, only when loud', () => {
      let glitches = 0;
      for (const seed of SEEDS) {
        const ticks = run(seed, 'drive', 300);
        for (const s of spans(ticks)) {
          if (s.kind !== 'glitch') continue;
          glitches += 1;
          expect(s.to - s.from + 1).toBeLessThanOrEqual(18);
          expect(Math.max(ticks[s.from]!.accent, ticks[s.from]!.kick)).toBeGreaterThan(0.7);
        }
      }
      expect(glitches).toBeGreaterThan(0);
      for (const seed of SEEDS) {
        const mid = spans(run(seed, 'build', 300, { intensity: 0.5 }));
        expect(mid.some((s) => s.kind === 'glitch')).toBe(false);
      }
    });

    it('clears at once on a cut it did not plan for', () => {
      const d = new Director(2);
      const clock = new Clock();
      let found = false;
      for (let i = 0; i < 400 * 60 && !found; i++) {
        const x = d.update(clock.frame('build', { intensity: 0.7 }));
        if (x.fx && x.fx.kind !== 'glitch') {
          d.event({ type: 'next' });
          const cut = d.update(clock.frame('build', { intensity: 0.7 }));
          expect(cut.cut).toBe(true);
          expect(cut.fx).toBeNull();
          found = true;
        }
      }
      expect(found).toBe(true);
    });
  });
});

describe('Director with chrome lettering (S3RL)', () => {
  const texts = (collection: Collection, scene: SceneId) => {
    const d = new Director(21, collection);
    const clock = new Clock();
    d.setTrack('Insanity to Chariot', 'Blue Cort');
    d.event({ type: 'lock', scene });
    return cuts(play(d, clock, 'drive', 40)).map((x) => x.shot);
  };

  it('keeps its words plain, so they fly in as words and not as spelled letters', () => {
    const words = texts(S3RL, 'rain').map((x) => x.text);
    expect(words.length).toBeGreaterThan(0);
    for (const w of words) expect(w).toEqual({ kind: 'word', text: 'chariot' });
    expect(texts(DEFAULT_COLLECTION, 'rain')[0]!.text).toEqual({
      kind: 'word',
      text: 'c h a r i o t',
    });
  });

  it('pairs a chrome title with flying words from its own voice on the flower', () => {
    const flying = S3RL.voice!.flying!.map((p) => p.join(' '));
    const extras = texts(S3RL, 'bloom').flatMap((x) => x.extras);
    expect(extras.length).toBeGreaterThan(0);
    for (const e of extras) expect(flying).toContain((e as { text: string }).text);
    for (const e of texts(DEFAULT_COLLECTION, 'bloom').flatMap((x) => x.extras))
      expect((e as { text: string }).text).toBe('c h a r i o t');
    // Title scenes carry the card the chrome title is drawn from.
    expect(texts(S3RL, 'title')[0]!.text).toMatchObject({ kind: 'card', word: 'Chariot' });
  });

  it('keeps lyric lines to hype words of its own voice and leaves other voices without flying pairs', () => {
    for (const pair of S3RL.voice!.flying!) for (const w of pair) expect(w).toBe(w.toLowerCase());
    expect(DEFAULT_COLLECTION.voice).toBeUndefined();
    expect(BACKROOMS.voice!.flying).toBeUndefined();
  });
});
