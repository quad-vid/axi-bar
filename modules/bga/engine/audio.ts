// Music analysis for the BGA director. Pure: frames in, musical state out (no DOM, no timers).
//
// Input: spectrum frames from the `spectrum` provider (48 log bands 30 Hz–16 kHz, already in dB mapped to
// 0..1, ~60 per second, 4 per second while silent). Output: smoothed and auto-gained levels, onset
// envelopes (kick / snare / hat), a tempo with a beat and 8th-note grid (phase-locked to the kicks), the
// bar position, and the song section (silence, calm, build, drive, break) the editing grammar follows.

export const BANDS = 48;
/** Band ranges: 30–150 Hz, 150–550 Hz, 550 Hz–2.5 kHz, 2.5–16 kHz. */
export const BASS: readonly [number, number] = [0, 13];
export const LOW_MID: readonly [number, number] = [13, 23];
export const MID: readonly [number, number] = [23, 35];
export const HIGH: readonly [number, number] = [35, 48];

export const MIN_BPM = 70;
export const MAX_BPM = 200;
/** Tempo octave the estimate is folded into. */
const FOLD_LOW = 90;
const FOLD_HIGH = 190;
/** The onset-strength signal is kept on a fixed 60 Hz grid. */
export const ODF_RATE = 60;
const ODF_SECONDS = 8;
const ODF_LEN = ODF_RATE * ODF_SECONDS;
const TEMPO_EVERY_S = 0.5;
const PHASE_EVERY_S = 0.25;
const REFRACTORY_S = 0.1;
/** Novelty compares the last 8 half-second summaries (4 s) with the 16 before (8 s). */
const NOVELTY_RECENT = 8;
const NOVELTY_CHUNKS = 24;
/** How early grid ticks fire, to make up for the analysis and display latency. */
export const GRID_LEAD_S = 0.025;

export type Section = 'silence' | 'calm' | 'build' | 'drive' | 'break';

export interface InputFrame {
  /** Helper clock, ms. */
  t: number;
  rms: number;
  silent: boolean;
  bands: readonly number[];
}

export interface Analysis {
  /** Seconds on the helper clock. */
  time: number;
  dt: number;
  /** Auto-gained band levels, 0..1. */
  bands: Float32Array;
  bass: number;
  mid: number;
  high: number;
  /** Overall loudness after auto gain, 0..1. */
  level: number;
  /** Envelopes that jump to the onset strength and decay (kick ~0.25 s, snare ~0.2 s, hat ~0.1 s). */
  kick: number;
  snare: number;
  hat: number;
  /** A strong onset of any kind this frame (0 when none). */
  accent: number;
  beat: boolean;
  /** An 8th-note grid tick (every beat is also an 8th). */
  eighth: boolean;
  beatPhase: number;
  beatIndex: number;
  /** 0..3 inside the bar, 0 = downbeat. */
  beatInBar: number;
  bpm: number;
  /** 0..1: how much the tempo is trusted (grid cuts need > 0.35). */
  confidence: number;
  /** Short-term loudness over the long-term average (1 = average). */
  energy: number;
  /**
   * How intense the music feels, 0 (still) .. 1 (full drive), smoothed over ~2 s: relative loudness, bass
   * and onset density, scaled down when the music is quiet in absolute terms.
   */
  intensity: number;
  /** Change of `intensity` per second, averaged over ~4 s (> 0 rising, < 0 falling). */
  trend: number;
  /** Spectral brightness (centroid of the bands), 0 dark .. 1 bright, smoothed over ~1 s. */
  brightness: number;
  /** Onsets per beat over the last 4 s (2 = every 8th). */
  onsetRate: number;
  /** Structural novelty 0..1: how different the last 4 s sound from the 8 s before. */
  novelty: number;
  /** True on the frame a new part of the song is detected (a novelty peak). */
  boundary: boolean;
  section: Section;
  sectionAge: number;
  silent: boolean;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function averageOf(list: readonly Float32Array[]): Float32Array {
  const out = new Float32Array(BANDS);
  for (const v of list) for (let i = 0; i < BANDS; i++) out[i] = out[i]! + v[i]!;
  for (let i = 0; i < BANDS; i++) out[i] = out[i]! / Math.max(1, list.length);
  return out;
}

function mean(values: ArrayLike<number>, [a, b]: readonly [number, number]): number {
  let sum = 0;
  for (let i = a; i < b; i++) sum += values[i] ?? 0;
  return sum / (b - a);
}

/** Positive spectral difference over a band range. */
function flux(
  now: ArrayLike<number>,
  prev: ArrayLike<number>,
  [a, b]: readonly [number, number],
): number {
  let sum = 0;
  for (let i = a; i < b; i++) {
    const d = (now[i] ?? 0) - (prev[i] ?? 0);
    if (d > 0) sum += d;
  }
  return sum / (b - a);
}

/** Adaptive threshold detector: an onset is a local peak clearly above the recent average. */
class OnsetDetector {
  private readonly history: number[] = [];
  private prev = 0;
  private prevPrev = 0;
  private lastTime = -Infinity;
  private readonly size: number;
  private readonly k: number;
  private readonly floor: number;

  constructor(size: number, k: number, floor: number) {
    this.size = size;
    this.k = k;
    this.floor = floor;
  }

  /** Feeds one value; returns the strength (0..1) of an onset that peaked on the previous frame. */
  push(value: number, time: number): number {
    const h = this.history;
    let m = 0;
    for (const v of h) m += v;
    m = h.length > 0 ? m / h.length : 0;
    let variance = 0;
    for (const v of h) variance += (v - m) * (v - m);
    const sd = h.length > 1 ? Math.sqrt(variance / h.length) : 0;
    const threshold = Math.max(this.floor, m + this.k * sd);
    const candidate = this.prev;
    const isPeak = candidate > threshold && candidate >= this.prevPrev && candidate > value;
    h.push(value);
    if (h.length > this.size) h.shift();
    this.prevPrev = this.prev;
    this.prev = value;
    if (!isPeak || time - this.lastTime < REFRACTORY_S) return 0;
    this.lastTime = time;
    return clamp01((candidate - threshold) / (threshold + 1e-6) / 2 + 0.35);
  }
}

/** Linear interpolation into `signal` at a fractional index (0 outside). */
function at(signal: ArrayLike<number>, index: number): number {
  const i = Math.floor(index);
  const f = index - i;
  const a = signal[i] ?? 0;
  const b = signal[i + 1] ?? 0;
  return a + (b - a) * f;
}

/**
 * Tempo from the autocorrelation of an onset-strength signal sampled at ODF_RATE, with fractional lags
 * so every half BPM is a distinct candidate. Returns the best BPM in [MIN_BPM, MAX_BPM] (not folded) and
 * a 0..1 confidence (how far the best peak stands above the average candidate).
 */
export function estimateTempo(
  signal: ArrayLike<number>,
): { bpm: number; confidence: number } | null {
  const scores = tempoScores(signal);
  return scores ? pickTempo(scores) : null;
}

/** Tempo candidates: MIN_BPM..MAX_BPM in half-BPM steps. */
export const TEMPO_CANDIDATES = Math.round((MAX_BPM - MIN_BPM) * 2) + 1;
export const candidateBpm = (index: number): number => MIN_BPM + index / 2;

const candidateIndex = (bpm: number): number => Math.round((bpm - MIN_BPM) * 2);

/**
 * Best candidate of a score table. Each candidate also collects half the score of its octaves (a beat
 * at 90 BPM is also every other beat at 180), and a wide prior around 140 BPM breaks ties toward the
 * tempos dance music uses. Confidence (0..1) is how far the winner stands above the average.
 */
export function pickTempo(scores: ArrayLike<number>): { bpm: number; confidence: number } | null {
  let best = -Infinity;
  let bestIndex = 0;
  let sum = 0;
  for (let i = 0; i < scores.length; i++) {
    const bpm = candidateBpm(i);
    const half = scores[candidateIndex(bpm / 2)] ?? 0;
    const double = scores[candidateIndex(bpm * 2)] ?? 0;
    const prior = Math.exp(-((Math.log2(bpm / 140) / 0.9) ** 2) / 2);
    const score = (scores[i]! + 0.5 * half + 0.5 * double) * (0.6 + 0.4 * prior);
    sum += score;
    if (score > best) {
      best = score;
      bestIndex = i;
    }
  }
  if (!(best > 0)) return null;
  const average = sum / scores.length;
  return {
    bpm: candidateBpm(bestIndex),
    confidence: clamp01(((best - average) / best) * 1.6 - 0.4),
  };
}

/** Normalised autocorrelation score of every tempo candidate, or null without enough signal. */
export function tempoScores(signal: ArrayLike<number>): Float32Array | null {
  const n = signal.length;
  if (n < ODF_RATE * 3) return null;
  let m = 0;
  for (let i = 0; i < n; i++) m += signal[i]!;
  m /= n;
  const z = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    z[i] = signal[i]! - m;
    energy += z[i]! * z[i]!;
  }
  if (energy <= 1e-9) return null;
  const scores = new Float32Array(TEMPO_CANDIDATES);
  for (let c = 0; c < TEMPO_CANDIDATES; c++) {
    const lag = (ODF_RATE * 60) / candidateBpm(c);
    let s = 0;
    for (let i = Math.ceil(lag); i < n; i++) s += z[i]! * at(z, i - lag);
    // Two-beat lag reinforces the true period over its neighbours.
    for (let i = Math.ceil(lag * 2); i < n; i++) s += 0.5 * z[i]! * at(z, i - lag * 2);
    scores[c] = Math.max(0, s / energy);
  }
  return scores;
}

/**
 * Where "now" (the end of `signal`) sits inside the beat, 0..1, for a known period: the comb of beat
 * positions that collects the most onset strength over the signal wins.
 */
export function estimatePhase(signal: ArrayLike<number>, periodFrames: number): number {
  const n = signal.length;
  const steps = 48;
  let best = -Infinity;
  let bestPhase = 0;
  for (let c = 0; c < steps; c++) {
    const phase = c / steps;
    let score = 0;
    for (let k = 0; ; k++) {
      const pos = n - 1 - (phase + k) * periodFrames;
      if (pos < 0) break;
      const w = 1 - pos / n / 2; // recent beats count a little more
      score += w * (at(signal, pos) + 0.5 * (signal[Math.round(pos)] ?? 0));
    }
    if (score > best) {
      best = score;
      bestPhase = phase;
    }
  }
  return bestPhase;
}

/** Folds a tempo into [FOLD_LOW, FOLD_HIGH] by octaves. */
export function foldTempo(bpm: number): number {
  let b = bpm;
  while (b < FOLD_LOW) b *= 2;
  while (b > FOLD_HIGH) b /= 2;
  return b;
}

export class Analyzer {
  private time = 0;
  private started = false;
  private lastInput = 0;
  private prevRaw: number[] = new Array<number>(BANDS).fill(0);
  private prevRawForFeatures: number[] = new Array<number>(BANDS).fill(0);
  private readonly lo = new Float32Array(BANDS).fill(0.3);
  private readonly hi = new Float32Array(BANDS).fill(0.6);
  private readonly smooth = new Float32Array(BANDS);
  private readonly kickDetector = new OnsetDetector(36, 1.4, 0.012);
  private readonly snareDetector = new OnsetDetector(36, 1.6, 0.012);
  private readonly hatDetector = new OnsetDetector(30, 1.7, 0.015);
  /** Full-band onset strength on a fixed grid (measured best on real mixes, see README "Tuning"). */
  private readonly odf = new Float32Array(ODF_LEN);
  private odfWrite = 0;
  private odfFilled = 0;
  private lastSlot = -1;
  private nextTempoAt = 0;
  private nextPhaseAt = 0;
  /** Tempo scores accumulated over ~20 s: a song rarely changes tempo, a window often lies. */
  private readonly tempoMemory = new Float32Array(TEMPO_CANDIDATES);
  private tempoMass = 0;
  private bpm = 0;
  private pendingBpm = 0;
  private pendingVotes = 0;
  private confidence = 0;
  private phase = 0;
  private beatIndex = 0;
  private lastBeatTime = -Infinity;
  private readonly barWeights = [0, 0, 0, 0];
  private barOffset = 0;
  private kick = 0;
  private snare = 0;
  private hat = 0;
  private shortLoud = 0;
  private longLoud = 0;
  private loudHistory: { time: number; value: number }[] = [];
  private quietSince = 0;
  private section: Section = 'silence';
  private sectionSince = 0;
  private lastDriveAt = -Infinity;
  private kickTimes: number[] = [];
  private onsetTimes: number[] = [];
  private fluxAvg = 0;
  private fluxPeak = 0.02;
  private intensity = 0;
  private intensityRaw = 0;
  private intensityHistory: { time: number; value: number }[] = [];
  private trend = 0;
  private brightness = 0.4;
  /** Half-second spectral summaries for novelty (oldest first), and the one being accumulated. */
  private chunks: Float32Array[] = [];
  private chunk = new Float32Array(BANDS);
  private chunkFrames = 0;
  private chunkStart = 0;
  private noveltyHistory: number[] = [];
  private novelty = 0;
  private lastBoundary = -Infinity;
  private boundaryPending = false;

  /** The onset-strength signal in time order (oldest first). */
  private odfSignal(): Float32Array {
    const out = new Float32Array(this.odfFilled);
    const start = (this.odfWrite - this.odfFilled + ODF_LEN) % ODF_LEN;
    for (let i = 0; i < this.odfFilled; i++) out[i] = this.odf[(start + i) % ODF_LEN]!;
    return out;
  }

  private pushOdf(value: number, t: number): void {
    const slot = Math.round(t * ODF_RATE);
    if (this.lastSlot < 0 || slot - this.lastSlot > ODF_RATE) this.lastSlot = slot - 1;
    // Fill the slots a slow or dropped frame skipped (a silent helper sends 4 frames per second).
    for (let s = this.lastSlot + 1; s <= slot; s++) {
      this.odf[this.odfWrite] = s === slot ? value : 0;
      this.odfWrite = (this.odfWrite + 1) % ODF_LEN;
      this.odfFilled = Math.min(ODF_LEN, this.odfFilled + 1);
    }
    if (slot > this.lastSlot) this.lastSlot = slot;
  }

  /** Forgets the tempo (a new track started). Levels and sections keep adapting on their own. */
  resetTempo(): void {
    this.tempoMemory.fill(0);
    this.tempoMass = 0;
    this.bpm = 0;
    this.confidence = 0;
    this.pendingVotes = 0;
  }

  push(frame: InputFrame): Analysis {
    // A monotonic clock of our own: the helper's restarts at 0 when it is relaunched.
    let step = this.started ? (frame.t - this.lastInput) / 1000 : 1 / 60;
    if (!(step > 0) || step > 2) step = 1 / 60;
    this.lastInput = frame.t;
    const dt = Math.min(step, 0.5);
    const t = this.started ? this.time + step : 0;
    this.started = true;
    this.time = t;
    const raw = frame.bands;

    // Auto gain per band: `lo` follows the floor (falls fast, rises slowly), `hi` the recent peaks.
    for (let i = 0; i < BANDS; i++) {
      const v = raw[i] ?? 0;
      const lo = this.lo[i]!;
      const hi = this.hi[i]!;
      this.lo[i] =
        v < lo ? lo + (v - lo) * Math.min(1, dt * 4) : lo + (v - lo) * Math.min(1, dt * 0.08);
      this.hi[i] = v > hi ? v : Math.max(hi - dt * 0.05, this.lo[i]! + 0.12);
      const n = clamp01((v - this.lo[i]!) / Math.max(0.12, this.hi[i]! - this.lo[i]!));
      const s = this.smooth[i]!;
      // Fast attack, slower release: reads as "punchy" on screen.
      this.smooth[i] =
        n > s ? s + (n - s) * Math.min(1, dt * 30) : s + (n - s) * Math.min(1, dt * 9);
    }

    const kickFlux = flux(raw, this.prevRaw, BASS);
    const snareFlux = flux(raw, this.prevRaw, MID) * 0.6 + flux(raw, this.prevRaw, LOW_MID) * 0.4;
    const hatFlux = flux(raw, this.prevRaw, HIGH);
    this.pushOdf(frame.silent ? 0 : flux(raw, this.prevRaw, [0, BANDS]), t);
    this.prevRaw = [...raw];

    const silentInput = frame.silent;
    const kickHit = silentInput ? 0 : this.kickDetector.push(kickFlux, t);
    const snareHit = silentInput ? 0 : this.snareDetector.push(snareFlux, t);
    const hatHit = silentInput ? 0 : this.hatDetector.push(hatFlux, t);

    this.kick = Math.max(this.kick * Math.exp(-dt / 0.12), kickHit);
    this.snare = Math.max(this.snare * Math.exp(-dt / 0.1), snareHit);
    this.hat = Math.max(this.hat * Math.exp(-dt / 0.05), hatHit);
    const onsetTime = t - dt; // detectors confirm a peak one frame late
    if (kickHit > 0) this.kickTimes.push(onsetTime);
    while (this.kickTimes.length > 0 && this.kickTimes[0]! < t - 4) this.kickTimes.shift();
    if (kickHit > 0 || snareHit > 0 || hatHit > 0.5) this.onsetTimes.push(onsetTime);
    while (this.onsetTimes.length > 0 && this.onsetTimes[0]! < t - 4) this.onsetTimes.shift();
    const allFlux = silentInput ? 0 : flux(raw, this.prevRawForFeatures, [0, BANDS]);
    this.prevRawForFeatures = [...raw];
    this.updateTexture(raw, allFlux, t, dt, silentInput);

    this.updateTempo(t);
    this.updatePhase(t);
    const grid = this.advanceGrid(dt, onsetTime, kickHit, snareHit);
    const loud = this.updateLoudness(frame, t, dt);
    this.updateIntensity(t, dt, silentInput);
    this.updateSection(t, loud, silentInput);

    const accent = Math.max(kickHit, snareHit * 0.8, hatHit * 0.5);
    return {
      time: t,
      dt,
      bands: Float32Array.from(this.smooth),
      bass: mean(this.smooth, BASS),
      mid: (mean(this.smooth, LOW_MID) + mean(this.smooth, MID)) / 2,
      high: mean(this.smooth, HIGH),
      level: mean(this.smooth, [0, BANDS]),
      kick: this.kick,
      snare: this.snare,
      hat: this.hat,
      accent,
      beat: grid.beat,
      eighth: grid.eighth,
      beatPhase: this.phase,
      beatIndex: this.beatIndex,
      beatInBar: (((this.beatIndex - this.barOffset) % 4) + 4) % 4,
      bpm: this.bpm,
      confidence: this.confidence,
      energy: this.longLoud > 0.01 ? this.shortLoud / this.longLoud : 0,
      section: this.section,
      sectionAge: t - this.sectionSince,
      intensity: this.intensity,
      trend: this.trend,
      brightness: this.brightness,
      onsetRate: this.onsetRate(),
      novelty: this.novelty,
      boundary: this.takeBoundary(),
      silent: this.section === 'silence',
    };
  }

  private updateTempo(t: number): void {
    if (t < this.nextTempoAt) return;
    this.nextTempoAt = t + TEMPO_EVERY_S;
    const scores = tempoScores(this.odfSignal());
    const decay = Math.exp(-TEMPO_EVERY_S / 20);
    for (let i = 0; i < TEMPO_CANDIDATES; i++) {
      this.tempoMemory[i] = this.tempoMemory[i]! * decay + (scores?.[i] ?? 0);
    }
    const picked = scores ? pickTempo(this.tempoMemory) : null;
    // Evidence: the memory needs a few seconds of music before its winner is worth following.
    this.tempoMass = this.tempoMass * decay + (scores ? 1 : 0);
    const estimate = picked
      ? { bpm: picked.bpm, confidence: picked.confidence * clamp01(this.tempoMass / 12) }
      : null;
    if (!estimate) {
      this.confidence = Math.max(0, this.confidence - 0.1);
      return;
    }
    const bpm = foldTempo(estimate.bpm);
    if (this.bpm === 0) {
      this.bpm = bpm;
      this.confidence = estimate.confidence;
      return;
    }
    const close = Math.abs(bpm - this.bpm) / this.bpm < 0.04;
    if (close) {
      this.bpm += (bpm - this.bpm) * 0.25;
      this.confidence += (estimate.confidence - this.confidence) * 0.3;
      this.pendingVotes = 0;
      return;
    }
    // A different tempo must win three estimates in a row before the grid follows it.
    if (Math.abs(bpm - this.pendingBpm) / bpm < 0.04) this.pendingVotes += 1;
    else {
      this.pendingBpm = bpm;
      this.pendingVotes = 1;
    }
    this.confidence = Math.max(0, this.confidence - 0.08);
    if (this.pendingVotes >= 3) {
      this.bpm = bpm;
      this.pendingVotes = 0;
      this.confidence = estimate.confidence * 0.7;
    }
  }

  /** Pulls the running phase toward the comb that fits the last 8 s best. */
  private updatePhase(t: number): void {
    if (t < this.nextPhaseAt || this.bpm <= 0) return;
    this.nextPhaseAt = t + PHASE_EVERY_S;
    const target = estimatePhase(this.odfSignal(), (ODF_RATE * 60) / this.bpm);
    let error = target - this.phase;
    error -= Math.round(error);
    this.phase += error * (this.confidence < 0.15 ? 0.6 : 0.3);
  }

  /** Advances the beat phase, nudging it toward kicks (and, softly, snares) near the grid. */
  private advanceGrid(
    dt: number,
    onsetTime: number,
    kickHit: number,
    snareHit: number,
  ): { beat: boolean; eighth: boolean } {
    if (this.bpm <= 0) return { beat: false, eighth: false };
    const period = 60 / this.bpm;
    const before = this.phase;
    this.phase += dt / period;
    const hit = kickHit > 0 ? kickHit : snareHit * 0.4;
    if (hit > 0) {
      // Phase of the onset itself (one frame ago), as an error around the nearest beat.
      let at = this.phase - (this.time - onsetTime) / period;
      at -= Math.round(at);
      const gain = this.confidence < 0.3 ? 0.35 : 0.12;
      if (Math.abs(at) < 0.25) this.phase -= at * gain * hit;
      if (kickHit > 0) {
        const slot =
          (((this.beatIndex + Math.round(this.phase - Math.floor(this.phase))) % 4) + 4) % 4;
        for (let i = 0; i < 4; i++) this.barWeights[i]! *= 0.97;
        this.barWeights[slot]! += kickHit;
      }
    }
    // The grid fires a little early: the analysis window lags the sound by ~20 ms and the frame still
    // has to travel to the page and be drawn.
    const lead = GRID_LEAD_S / period;
    const shiftedBefore = before + lead;
    const shiftedNow = this.phase + lead;
    let beat = false;
    let eighth = false;
    // A phase correction across an integer must not fire the same beat twice.
    const fresh = this.time - this.lastBeatTime > period * 0.5;
    if (Math.floor(shiftedNow) > Math.floor(shiftedBefore) && fresh) {
      this.lastBeatTime = this.time;
      beat = true;
      eighth = true;
      this.beatIndex += 1;
      if (this.beatIndex % 16 === 0) {
        let best = 0;
        for (let i = 1; i < 4; i++) if (this.barWeights[i]! > this.barWeights[best]!) best = i;
        this.barOffset = best;
      }
    } else if (Math.floor(shiftedNow * 2) > Math.floor(shiftedBefore * 2)) {
      eighth = true;
    }
    if (this.phase >= 1) this.phase -= Math.floor(this.phase);
    else if (this.phase < 0) this.phase += 1;
    return { beat, eighth };
  }

  private onsetRate(): number {
    const beatRate = this.bpm > 0 ? this.bpm / 60 : 2;
    return this.onsetTimes.length / 4 / beatRate;
  }

  private takeBoundary(): boolean {
    const b = this.boundaryPending;
    this.boundaryPending = false;
    return b;
  }

  /** Brightness, spectral-change level and the half-second summaries behind the novelty curve. */
  private updateTexture(
    raw: readonly number[],
    allFlux: number,
    t: number,
    dt: number,
    silent: boolean,
  ): void {
    this.fluxAvg += (allFlux - this.fluxAvg) * Math.min(1, dt / 0.6);
    this.fluxPeak = Math.max(this.fluxAvg, this.fluxPeak * Math.exp(-dt / 25), 0.004);
    let sum = 0;
    let weighted = 0;
    for (let i = 0; i < BANDS; i++) {
      const v = raw[i] ?? 0;
      sum += v;
      weighted += v * i;
    }
    const centroid = sum > 0.01 ? weighted / sum / (BANDS - 1) : this.brightness;
    // Centroids of real mixes sit around 0.3..0.6: stretch that range to 0..1.
    const bright = clamp01((centroid - 0.28) / 0.3);
    this.brightness += (bright - this.brightness) * Math.min(1, dt / 1);
    if (silent) return;
    if (this.chunkFrames === 0) this.chunkStart = t;
    for (let i = 0; i < BANDS; i++) this.chunk[i] = this.chunk[i]! + (raw[i] ?? 0);
    this.chunkFrames += 1;
    if (t - this.chunkStart < 0.5) return;
    const done = this.chunk.map((v) => v / this.chunkFrames);
    this.chunk = new Float32Array(BANDS);
    this.chunkFrames = 0;
    this.chunks.push(done);
    if (this.chunks.length > NOVELTY_CHUNKS) this.chunks.shift();
    this.updateNovelty(t);
  }

  /**
   * Novelty: cosine distance between the average spectrum of the last 4 s and of the 8 s before, plus
   * the change in level. A peak well above the recent novelty level is a boundary between song parts.
   */
  private updateNovelty(t: number): void {
    if (this.chunks.length < NOVELTY_CHUNKS) return;
    const recent = averageOf(this.chunks.slice(-NOVELTY_RECENT));
    const before = averageOf(this.chunks.slice(0, NOVELTY_CHUNKS - NOVELTY_RECENT));
    let dot = 0;
    let na = 0;
    let nb = 0;
    let la = 0;
    let lb = 0;
    for (let i = 0; i < BANDS; i++) {
      const a = recent[i]!;
      const b = before[i]!;
      dot += a * b;
      na += a * a;
      nb += b * b;
      la += a;
      lb += b;
    }
    const cos = na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 1;
    const level = Math.abs(la - lb) / BANDS;
    const value = clamp01((1 - cos) * 6 + level * 2.5);
    const h = this.noveltyHistory;
    const m = h.length > 0 ? h.reduce((x, y) => x + y, 0) / h.length : value;
    const sd =
      h.length > 1 ? Math.sqrt(h.reduce((x, y) => x + (y - m) * (y - m), 0) / h.length) : 0;
    const prev = this.novelty;
    this.novelty = value;
    h.push(value);
    if (h.length > 60) h.shift();
    // A rising novelty well above its recent level, at least 8 s after the last boundary.
    if (
      value > prev &&
      value > m + 1.6 * sd &&
      value > 0.12 &&
      t - this.lastBoundary > 8 &&
      h.length > 8
    ) {
      this.lastBoundary = t;
      this.boundaryPending = true;
    }
  }

  /**
   * Intensity: relative loudness, bass and onset density, gated by absolute level so a quiet passage never
   * reads as intense. Rises in ~1 s, falls in ~2.5 s, like a listener's sense of it.
   */
  private updateIntensity(t: number, dt: number, silent: boolean): void {
    // Ranges measured on real mixes: a drive reads ~0.8, a breakdown ~0.2 (README "Tuning").
    const ratio = this.longLoud > 0.01 ? this.shortLoud / this.longLoud : 0;
    const loudRel = clamp01((ratio - 0.75) / 0.4);
    const bass = clamp01((mean(this.smooth, BASS) - 0.2) / 0.6);
    const density = clamp01((this.onsetRate() - 1.2) / 2);
    const gate = clamp01(this.shortLoud / 0.22);
    const raw = silent ? 0 : (0.35 * loudRel + 0.35 * bass + 0.3 * density) * gate;
    this.intensityRaw = raw;
    const rate = raw > this.intensity ? dt / 1.1 : dt / 2.5;
    this.intensity += (raw - this.intensity) * Math.min(1, rate);
    this.intensityHistory.push({ time: t, value: this.intensity });
    while (this.intensityHistory.length > 0 && this.intensityHistory[0]!.time < t - 4)
      this.intensityHistory.shift();
    const first = this.intensityHistory[0];
    const slope =
      first && t - first.time > 1 ? (this.intensity - first.value) / (t - first.time) : 0;
    this.trend += (slope - this.trend) * Math.min(1, dt / 1.5);
  }

  private updateLoudness(frame: InputFrame, t: number, dt: number): number {
    const loud = frame.silent ? 0 : mean(frame.bands, [0, BANDS]);
    this.shortLoud += (loud - this.shortLoud) * Math.min(1, dt / 0.8);
    // The long average follows the short one (not single frames), and starts from it after silence:
    // seeding it from one frame (a kick peak) made the first half minute read as quieter than average.
    const longRate = this.longLoud < 0.01 ? 1 : Math.min(1, dt / 14);
    this.longLoud += (this.shortLoud - this.longLoud) * longRate;
    this.loudHistory.push({ time: t, value: this.shortLoud });
    while (this.loudHistory.length > 0 && this.loudHistory[0]!.time < t - 4)
      this.loudHistory.shift();
    return loud;
  }

  private updateSection(t: number, loud: number, silent: boolean): void {
    if (silent || loud < 0.04) {
      if (this.quietSince === 0) this.quietSince = t;
    } else {
      this.quietSince = 0;
    }
    // Sections are a reading of the intensity curve (the director itself follows the intensity).
    const i = this.intensity;
    let next: Section;
    if (this.quietSince !== 0 && t - this.quietSince > 1.2) next = 'silence';
    else if (i > (this.section === 'drive' ? 0.5 : 0.58)) next = 'drive';
    else if (t - this.lastDriveAt < 40 && i < 0.36) next = 'break';
    else if (this.trend > 0.025 && i > 0.3) next = 'build';
    else next = 'calm';

    if (this.section === 'drive') this.lastDriveAt = t;
    if (next === this.section) return;
    const age = t - this.sectionSince;
    // Hold a section at least 2 s (1 s to leave silence) so the editing does not flicker.
    const hold = this.section === 'silence' ? 0.4 : next === 'silence' ? 0 : 2;
    if (age < hold) return;
    this.section = next;
    this.sectionSince = t;
  }
}
