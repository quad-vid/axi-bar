import { describe, expect, it } from 'vitest';
import {
  HISTORY_WINDOW_MS,
  SPARK_MAX_SAMPLES,
  percent,
  pruneSamples,
  readHistoryPayload,
  recordLive,
  sparkPath,
  type UsageSample,
} from './model';

const NOW = Date.UTC(2026, 0, 1);

describe('system model', () => {
  it('rounds and clamps percentages, rejecting non-numbers', () => {
    expect([22.8, -5, 140, Number.NaN, '3', null].map(percent)).toEqual([
      23,
      0,
      100,
      null,
      null,
      null,
    ]);
  });

  it('validates history payloads strictly', () => {
    const good = { t: NOW - 1000, cpu: 10, ram: 20 };
    const payload = {
      samples: [
        good,
        { t: NOW - 500, cpu: 101, ram: 1 },
        { t: NOW - 500, cpu: -1, ram: 1 },
        { t: Number.NaN, cpu: 1, ram: 1 },
        { t: NOW, cpu: '5', ram: 1 },
        { t: NOW, cpu: 5 },
        null,
        'x',
        { t: NOW - HISTORY_WINDOW_MS - 1, cpu: 1, ram: 1 },
      ],
    };
    expect(readHistoryPayload(payload, NOW)).toEqual([good]);
    for (const bad of [null, 5, {}, { samples: 'x' }, { samples: {} }]) {
      expect(readHistoryPayload(bad, NOW)).toEqual([]);
    }
  });

  it('sorts, caps and copies validated samples', () => {
    const input = Array.from({ length: 500 }, (_, i) => ({ t: NOW - i * 100, cpu: 1, ram: 1 }));
    const out = readHistoryPayload({ samples: input }, NOW);
    expect(out.length).toBeLessThanOrEqual(SPARK_MAX_SAMPLES);
    expect(out.map((s) => s.t)).toEqual(out.map((s) => s.t).toSorted((a, b) => a - b));
    expect(out[0]).not.toBe(input[0]);
  });

  it('prunes by age and records live samples', () => {
    const samples: UsageSample[] = [{ t: NOW - HISTORY_WINDOW_MS - 1, cpu: 1, ram: 1 }];
    recordLive(samples, 5, null, NOW);
    expect(samples).toHaveLength(1);
    recordLive(samples, 5, 6, NOW);
    expect(samples).toEqual([{ t: NOW, cpu: 5, ram: 6 }]);
  });

  it('caps pruned samples to the newest SPARK_MAX_SAMPLES', () => {
    const samples = Array.from({ length: 200 }, (_, i) => ({ t: NOW - 200 + i, cpu: 1, ram: 1 }));
    pruneSamples(samples, NOW);
    expect(samples).toHaveLength(SPARK_MAX_SAMPLES);
    expect(samples.at(-1)?.t).toBe(NOW - 1);
  });

  it('draws a path across the window and nothing for fewer than two samples', () => {
    const one = [{ t: NOW, cpu: 50, ram: 50 }];
    expect(sparkPath(one, 'cpu', NOW)).toBe('');
    const two = [
      { t: NOW - HISTORY_WINDOW_MS, cpu: 0, ram: 100 },
      { t: NOW, cpu: 100, ram: 0 },
    ];
    expect(sparkPath(two, 'cpu', NOW)).toBe('M0.0 40.0 L160.0 2.0');
    expect(sparkPath(two, 'ram', NOW)).toBe('M0.0 2.0 L160.0 40.0');
  });
});
