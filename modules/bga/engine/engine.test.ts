import { describe, expect, it } from 'vitest';
import type { InputFrame } from './audio';
import { Director, type Direction } from './director';
import { Engine } from './engine';

/** A steady fake song: 60 frames per second, a kick every 0.4 s, louder after 20 s. */
function song(seconds: number): InputFrame[] {
  const out: InputFrame[] = [];
  for (let i = 0; i < seconds * 60; i++) {
    const t = (i * 1000) / 60;
    const kick = i % 24 < 3;
    const level = (t > 20000 ? 0.7 : 0.35) + (kick ? 0.3 : 0);
    out.push({ t, rms: level, silent: false, bands: Array.from({ length: 48 }, () => level) });
  }
  return out;
}

function shots(seed: number, frames: readonly InputFrame[]): string[] {
  const engine = new Engine({ seed });
  engine.setTrack('Insanity to Chariot', 'Blue Cort');
  const out: string[] = [];
  for (const f of frames) {
    const d = engine.push(f);
    if (d.cut) out.push(`${f.t.toFixed(0)}:${d.shot.scene}:${d.shot.variant}:${d.shot.seed}`);
  }
  return out;
}

describe('Engine', () => {
  const frames = song(40);

  it('gives the same shots for the same seed and the same frames', () => {
    const a = shots(7, frames);
    expect(a.length).toBeGreaterThan(5);
    expect(shots(7, frames)).toEqual(a);
  });

  it('gives different shots for a different seed without a track', () => {
    const run = (seed: number): string[] => {
      const engine = new Engine({ seed });
      return frames.map((f) => engine.push(f)).map((d) => `${d.shot.scene}:${d.shot.seed}`);
    };
    expect(run(7)).not.toEqual(run(8));
  });

  it('forwards events and exposes the current analysis and track', () => {
    const engine = new Engine({ seed: 1 });
    engine.push(frames[0]!);
    expect(engine.analysis?.time).toBe(0);
    const before = engine.push(frames[1]!).shot.serial;
    engine.event({ type: 'next' });
    expect(engine.push(frames[2]!).shot.serial).toBeGreaterThan(before);
    engine.setTrack('Insanity to Chariot', 'Blue Cort');
    expect(engine.track.cardWord).toBeTruthy();
  });

  describe('transitions', () => {
    /** Pushes until a dissolve starts; returns the engine, the time (s) it started at and its shot and length. */
    function untilDissolve(): { engine: Engine; at: number; serial: number; seconds: number } {
      const engine = new Engine({ seed: 7 });
      engine.setTrack('Insanity to Chariot', 'Blue Cort');
      for (const f of song(40)) {
        const d = engine.push(f);
        if (d.cut && d.transition.kind === 'dissolve')
          return {
            engine,
            at: engine.analysis!.time,
            serial: d.shot.serial,
            seconds: d.transition.seconds,
          };
      }
      throw new Error('no dissolve in the song');
    }

    it('says what the host renders: the outgoing shot, eased progress, the program', () => {
      const { engine, at, serial } = untilDissolve();
      const v0 = engine.transition(at);
      expect(v0).toMatchObject({ state: 'transitioning', kind: 'dissolve', progress: 0 });
      expect(v0.from?.shot.serial).toBe(serial - 1);
      const v = engine.transition(at + 0.6);
      expect(v.progress).toBeCloseTo(0.6 / 1.2);
      expect(engine.transition(at + 10)).toMatchObject({ state: 'idle', from: null, progress: 1 });
    });

    it('defaults its clock to the frame time and takes the host clock when given one', () => {
      const frames = song(40);
      const run = (clock: ((t: number) => number) | null): string[] => {
        const engine = new Engine({ seed: 7 });
        engine.setTrack('Insanity to Chariot', 'Blue Cort');
        const out: string[] = [];
        for (const f of frames) {
          const d = clock ? engine.push(f, clock(f.t)) : engine.push(f);
          if (d.cut) out.push(`${d.shot.scene}:${d.transition.kind}`);
        }
        return out;
      };
      // The same clock, in seconds, shifted: the same shots.
      expect(run((t) => t / 1000 + 1000)).toEqual(run(null));
    });

    it('holds rhythm cuts while a transition runs and lets them through after it', () => {
      const { engine, at, seconds } = untilDissolve();
      const during: boolean[] = [];
      const after: boolean[] = [];
      for (const f of song(40)) {
        const t = f.t / 1000;
        if (t <= at) continue;
        const d = engine.push(f, t);
        if (t < at + seconds) during.push(d.cut);
        else after.push(d.cut);
      }
      expect(during.length).toBeGreaterThan(10);
      expect(during.some(Boolean)).toBe(false);
      expect(after.some(Boolean)).toBe(true);
    });

    it('treats an unknown transition kind as a cut, warning once, without holding the Guard', () => {
      /** A director whose every rhythm cut asks for a kind nobody registered. */
      class Wormhole extends Director {
        override update(...args: Parameters<Director['update']>): Direction {
          const d = super.update(...args);
          return d.cut && d.transition.kind !== 'cut'
            ? { ...d, transition: { ...d.transition, kind: 'wormhole' } }
            : d;
        }
      }
      const engine = new Engine({ seed: 7, director: new Wormhole(7) });
      const warnings: string[] = [];
      engine.warn = (m) => warnings.push(m);
      engine.setTrack('Insanity to Chariot', 'Blue Cort');
      let asked = 0;
      for (const f of song(40)) {
        const d = engine.push(f);
        if (d.cut && d.transition.kind === 'wormhole') {
          asked += 1;
          // Played as a cut: idle at once, so nothing holds the Guard.
          expect(engine.transition(f.t / 1000)).toMatchObject({ state: 'idle', from: null });
        }
      }
      expect(asked).toBeGreaterThan(1);
      expect(warnings).toEqual(['bga: unknown transition "wormhole", cutting instead']);
    });

    it('lets a priority event cut through and snap to idle', () => {
      const { engine, at } = untilDissolve();
      const frames = song(40);
      const f = frames.find((x) => x.t / 1000 > at + 0.1)!;
      engine.event({ type: 'workspace', name: '2' });
      const d = engine.push(f, at + 0.1);
      expect(d.cut).toBe(true);
      expect(engine.transition(at + 0.1)).toMatchObject({ state: 'idle', from: null });
    });
  });
});
