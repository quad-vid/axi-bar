import { describe, expect, it } from 'vitest';
import {
  Analyzer,
  BANDS,
  ODF_RATE,
  estimatePhase,
  estimateTempo,
  foldTempo,
  type Analysis,
  type InputFrame,
} from './audio';

/** A drum-machine-ish mix: kicks on every beat, a snare on the backbeats, 16th hats, a pad. */
function song(bpm: number, seconds: number, start = 0, gain = 1): InputFrame[] {
  const frames: InputFrame[] = [];
  const period = 60 / bpm;
  for (let f = 0; f < seconds * 60; f++) {
    const t = start + f / 60;
    const sinceBeat = t % period;
    // Hats on every 16th, the way most dance tracks keep time.
    const sinceHalf = t % (period / 4);
    const kick = Math.exp(-sinceBeat / 0.05);
    const hat = Math.exp(-sinceHalf / 0.03);
    // A snare on the backbeats (beats 2 and 4), in the mids.
    const backbeat = Math.floor(t / period) % 2 === 1 ? kick : 0;
    const bands = Array.from({ length: BANDS }, (_, i) => {
      const pad = 0.35;
      const k = i < 13 ? 0.55 * kick : i < 23 ? 0.3 * kick : 0;
      const sn = i >= 23 && i < 35 ? 0.35 * backbeat : 0;
      const h = i >= 35 ? 0.3 * hat : 0;
      return Math.min(1, (pad + k + sn + h) * gain);
    });
    frames.push({ t: t * 1000, rms: 0.3 * gain, silent: false, bands });
  }
  return frames;
}

function silence(seconds: number, start: number): InputFrame[] {
  return Array.from({ length: Math.round(seconds * 4) }, (_, f) => ({
    t: (start + f / 4) * 1000,
    rms: 0,
    silent: true,
    bands: new Array<number>(BANDS).fill(0),
  }));
}

function run(analyzer: Analyzer, frames: InputFrame[]): Analysis[] {
  return frames.map((f) => analyzer.push(f));
}

describe('tempo', () => {
  it('estimateTempo finds an impulse train at 120 BPM', () => {
    const signal = new Float32Array(ODF_RATE * 8);
    for (let i = 0; i < signal.length; i += ODF_RATE / 2) signal[i] = 1;
    expect(foldTempo(estimateTempo(signal)!.bpm)).toBeCloseTo(120, 0);
  });

  it('needs three seconds of signal', () => {
    expect(estimateTempo(new Float32Array(ODF_RATE))).toBeNull();
    expect(estimateTempo(new Float32Array(ODF_RATE * 4))).toBeNull();
  });

  it('folds tempos into one octave', () => {
    expect(foldTempo(60)).toBe(120);
    expect(foldTempo(200)).toBe(100);
    expect(foldTempo(140)).toBe(140);
  });

  it('estimatePhase finds where now sits in the beat', () => {
    const signal = new Float32Array(ODF_RATE * 6);
    // Beats every 30 frames, the last one 10 frames before the end.
    for (let i = signal.length - 1 - 10; i >= 0; i -= 30) signal[i] = 1;
    expect(estimatePhase(signal, 30)).toBeCloseTo(10 / 30, 1);
  });
});

describe('Analyzer', () => {
  it.each([128, 150, 174])('locks a beat grid onto a %i BPM drum pattern', (bpm) => {
    const analyzer = new Analyzer();
    const out = run(analyzer, song(bpm, 24));
    const last = out[out.length - 1]!;
    expect(last.bpm).toBeGreaterThan(bpm - 2);
    expect(last.bpm).toBeLessThan(bpm + 2);
    expect(last.confidence).toBeGreaterThan(0.35);
    // Beat ticks in the last 8 s: one per period, landing near the kicks.
    const beats = out.filter((a) => a.beat && a.time > 16).map((a) => a.time);
    const period = 60 / bpm;
    expect(beats.length).toBeGreaterThan(8 / period - 2);
    expect(beats.length).toBeLessThan(8 / period + 2);
    for (const b of beats) {
      let off = (b % period) / period;
      if (off > 0.5) off -= 1;
      expect(Math.abs(off)).toBeLessThan(0.15);
    }
    // Eighths are twice as many as beats.
    const eighths = out.filter((a) => a.eighth && a.time > 16).length;
    expect(eighths).toBeGreaterThanOrEqual(beats.length * 2 - 2);
  });

  it('auto-gains: the same song at half level reads about the same', () => {
    const loud = run(new Analyzer(), song(140, 10)).at(-1)!;
    const quiet = run(new Analyzer(), song(140, 10, 0, 0.6)).at(-1)!;
    expect(Math.abs(loud.level - quiet.level)).toBeLessThan(0.25);
    expect(quiet.bands.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it('flags kicks and decays them', () => {
    const out = run(new Analyzer(), song(120, 6));
    expect(Math.max(...out.map((a) => a.kick))).toBeGreaterThan(0.3);
    expect(Math.min(...out.slice(60).map((a) => a.kick))).toBeLessThan(0.1);
  });

  it('follows the song through silence, drive and a breakdown', () => {
    const analyzer = new Analyzer();
    const quiet = run(analyzer, silence(3, 0));
    expect(quiet.at(-1)!.section).toBe('silence');
    // A full mix: louder than the pad that follows, as a drive is against its breakdown.
    const drive = run(analyzer, song(140, 20, 3, 1.3));
    expect(drive.at(-1)!.section).toBe('drive');
    expect(drive.at(-1)!.intensity).toBeGreaterThan(0.5);
    // Breakdown: the pad alone, much quieter.
    const pad: InputFrame[] = Array.from({ length: 60 * 8 }, (_, f) => ({
      t: (23 + f / 60) * 1000,
      rms: 0.1,
      silent: false,
      bands: new Array<number>(BANDS).fill(0.18),
    }));
    const breakdown = run(analyzer, pad).at(-1)!;
    expect(breakdown.section).toBe('break');
    expect(breakdown.intensity).toBeLessThan(0.3);
    expect(run(analyzer, silence(3, 31)).at(-1)!.section).toBe('silence');
  });

  it('keeps its own clock when the helper restarts', () => {
    const analyzer = new Analyzer();
    run(analyzer, song(140, 5));
    const before = analyzer.push(song(140, 1, 5)[0]!).time;
    const after = run(analyzer, song(140, 2, 0));
    expect(after[0]!.time).toBeGreaterThan(before);
    expect(after.every((a, i) => i === 0 || a.time > after[i - 1]!.time)).toBe(true);
  });

  it('forgets the tempo on resetTempo', () => {
    const analyzer = new Analyzer();
    run(analyzer, song(150, 12));
    analyzer.resetTempo();
    const next = analyzer.push(song(150, 1, 12)[0]!);
    expect(next.bpm).toBe(0);
    expect(next.confidence).toBe(0);
  });

  it('reads more intensity in a full mix than in a sparse passage, and brightness from the spectrum', () => {
    const analyzer = new Analyzer();
    const full = run(analyzer, song(140, 12, 0, 1.3)).at(-1)!;
    const sparse: InputFrame[] = Array.from({ length: 60 * 10 }, (_, f) => ({
      t: (12 + f / 60) * 1000,
      rms: 0.1,
      silent: false,
      // Highs only: a thin, bright passage.
      bands: Array.from({ length: BANDS }, (_, i) => (i > 30 ? 0.35 : 0.08)),
    }));
    const thin = run(analyzer, sparse).at(-1)!;
    expect(full.intensity).toBeGreaterThan(thin.intensity + 0.25);
    expect(thin.brightness).toBeGreaterThan(full.brightness);
    expect(thin.trend).toBeLessThanOrEqual(0);
  });

  it('marks a boundary when the song changes its sound', () => {
    const analyzer = new Analyzer();
    const a = run(analyzer, song(140, 20, 0, 1.2));
    expect(a.some((x) => x.boundary)).toBe(false);
    // Same tempo, another timbre: the lows drop out and the highs come in.
    const other: InputFrame[] = song(140, 14, 20, 1.2).map((f) => ({
      ...f,
      bands: f.bands.map((v, i) => (i < 20 ? v * 0.35 : Math.min(1, v * 1.8))),
    }));
    const b = run(analyzer, other);
    const at = b.find((x) => x.boundary)?.time;
    expect(at).toBeDefined();
    expect(at!).toBeGreaterThan(20);
    expect(at!).toBeLessThan(28);
    expect(Math.max(...b.map((x) => x.novelty))).toBeGreaterThan(0.12);
  });
});
