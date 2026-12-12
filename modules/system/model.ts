export function field(output: unknown, name: string): unknown {
  return output !== null && typeof output === 'object'
    ? (output as Record<string, unknown>)[name]
    : undefined;
}

export function percent(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(0, Math.min(100, value)))
    : null;
}

export interface UsageSample {
  /** Epoch milliseconds. */
  t: number;
  /** CPU usage, 0–100. */
  cpu: number;
  /** RAM usage, 0–100. */
  ram: number;
}

export const HISTORY_WINDOW_MS = 5 * 60_000;
/** Defensive cap on the history length; also keeps the bus payload far below 64 KB. */
export const SPARK_MAX_SAMPLES = 120;
/** Providers may emit faster than every 2.5 s; keeping 5 min inside the cap needs a floor. */
export const MIN_SAMPLE_GAP_MS = HISTORY_WINDOW_MS / SPARK_MAX_SAMPLES;

/** Drops samples older than the window, in place. */
export function pruneSamples(samples: UsageSample[], now: number): void {
  const cutoff = now - HISTORY_WINDOW_MS;
  let drop = 0;
  while (drop < samples.length && (samples[drop]?.t ?? 0) < cutoff) drop++;
  samples.splice(0, drop);
  if (samples.length > SPARK_MAX_SAMPLES) samples.splice(0, samples.length - SPARK_MAX_SAMPLES);
}

/**
 * Records the latest cpu/ram pair. Needs both values. A pair less than `MIN_SAMPLE_GAP_MS` after
 * the previous sample (cpu and memory emit separately) overwrites it instead of adding one.
 * Prunes by age and cap.
 */
export function recordLive(
  samples: UsageSample[],
  cpu: number | null,
  ram: number | null,
  now: number,
): void {
  if (cpu === null || ram === null) return;
  const last = samples[samples.length - 1];
  if (last !== undefined && now - last.t < MIN_SAMPLE_GAP_MS) {
    last.cpu = cpu;
    last.ram = ram;
  } else {
    samples.push({ t: now, cpu, ram });
  }
  pruneSamples(samples, now);
}

function level(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : undefined;
}

/**
 * Validates an untrusted bus payload (`{ samples: [...] }`): keeps only entries with a finite `t`
 * and cpu/ram finite in 0–100, inside the window, newest `SPARK_MAX_SAMPLES`, as fresh objects.
 */
export function readHistoryPayload(payload: unknown, now: number): UsageSample[] {
  const raw = field(payload, 'samples');
  if (!Array.isArray(raw)) return [];
  const samples: UsageSample[] = [];
  for (const entry of (raw as unknown[]).slice(-SPARK_MAX_SAMPLES * 4)) {
    const t = field(entry, 't');
    const cpu = level(field(entry, 'cpu'));
    const ram = level(field(entry, 'ram'));
    if (typeof t === 'number' && Number.isFinite(t) && cpu !== undefined && ram !== undefined) {
      samples.push({ t, cpu, ram });
    }
  }
  samples.sort((a, b) => a.t - b.t);
  pruneSamples(samples, now);
  return samples;
}

export const SPARK_WIDTH = 160;
export const SPARK_HEIGHT = 42;

/** SVG path data for the window ending at `now`, newest at the right edge. Needs two samples. */
export function sparkPath(
  samples: readonly UsageSample[],
  key: 'cpu' | 'ram',
  now: number,
): string {
  if (samples.length < 2) return '';
  const points = samples.map((sample) => {
    const x = Math.min(
      SPARK_WIDTH,
      Math.max(0, (SPARK_WIDTH * (sample.t - (now - HISTORY_WINDOW_MS))) / HISTORY_WINDOW_MS),
    );
    const y = SPARK_HEIGHT - 2 - (sample[key] / 100) * (SPARK_HEIGHT - 4);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return `M${points.join(' L')}`;
}
