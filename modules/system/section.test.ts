import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from '../../core/runtime/store';
import type { SectionContext } from '../../core/sdk/types';
import { mountSection } from './section';

type TestContext = Pick<SectionContext, 'providers' | 'emit' | 'on'>;

const T0 = Date.UTC(2026, 0, 1);

function harness() {
  const cpu = writable<unknown>(null);
  const memory = writable<unknown>(null);
  const release = vi.fn();
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const emitted: { topic: string; data: unknown }[] = [];
  const deliver = (topic: string, data: unknown): void => {
    for (const cb of [...(listeners.get(topic) ?? [])]) cb(data);
  };
  const emit = vi.fn<SectionContext['emit']>((topic, data) => {
    emitted.push({ topic, data });
    // Same as core/bus/bus.ts: the emitter's own window receives the event too.
    deliver(topic, data);
  });
  const ctx = {
    providers: {
      get(name) {
        if (name !== 'cpu' && name !== 'memory') throw new Error(`unexpected ${name}`);
        const store = name === 'cpu' ? cpu : memory;
        return {
          subscribe(run) {
            const off = store.subscribe(run);
            return () => {
              off();
              release(name);
            };
          },
        };
      },
    },
    emit,
    on(topic, cb) {
      const set = listeners.get(topic) ?? new Set();
      listeners.set(topic, set);
      set.add(cb);
      return () => set.delete(cb);
    },
  } satisfies TestContext;
  const target = document.createElement('div');
  const stat = (label: string) =>
    Array.from(target.querySelectorAll('.sys-col'))
      .find((col) => col.querySelector('.sys-dim')?.textContent === label)
      ?.querySelector('.sys-stat')?.textContent;
  const path = (key: 'cpu' | 'ram') =>
    target.querySelector(`.sys-${key} path`)?.getAttribute('d') ?? '';
  return { ctx, target, cpu, memory, release, listeners, emitted, deliver, stat, path };
}

const sample = (ageMs: number, cpu: number, ram: number) => ({ t: T0 - ageMs, cpu, ram });

afterEach(() => {
  vi.useRealTimers();
});

describe('system section', () => {
  it('renders labelled columns with large values and aria-hidden sparklines', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const h = harness();
    mountSection(h.target, h.ctx);
    expect(h.stat('CPU · 5 min')).toBe('—');
    expect(h.stat('RAM · 5 min')).toBe('—');
    h.cpu.set({ usage: 22.8 });
    h.memory.set({ usage: 61 });
    expect(h.stat('CPU · 5 min')).toBe('23 %');
    expect(h.stat('RAM · 5 min')).toBe('61 %');
    const svgs = h.target.querySelectorAll('svg.sys-spark');
    expect(svgs).toHaveLength(2);
    for (const svg of svgs) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('viewBox')).toBe('0 0 160 42');
    }
    expect(h.target.querySelector('.sys-duo')).not.toBeNull();
    expect(h.target.querySelector('[role="group"][aria-label]')).not.toBeNull();
  });

  it('asks the bar for its history on mount and listens for the reply', () => {
    const h = harness();
    mountSection(h.target, h.ctx);
    expect(h.emitted).toEqual([{ topic: 'history-request', data: {} }]);
    expect([...h.listeners.keys()].toSorted()).toEqual(['history']);
  });

  it('draws immediately from the seeded history, without waiting for live data', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const h = harness();
    mountSection(h.target, h.ctx);
    h.deliver('history', { samples: [sample(60_000, 10, 40), sample(30_000, 30, 42)] });
    expect(h.path('cpu')).toMatch(/^M[\d. L]+$/);
    expect(h.path('ram')).toMatch(/^M[\d. L]+$/);
    expect(h.stat('CPU · 5 min')).toBe('30 %');
    expect(h.stat('RAM · 5 min')).toBe('42 %');
  });

  it('keeps the reply with the most samples and ignores shorter or later smaller ones', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const h = harness();
    mountSection(h.target, h.ctx);
    h.deliver('history', { samples: [sample(20_000, 1, 1), sample(10_000, 2, 2)] });
    h.deliver('history', {
      samples: [sample(30_000, 5, 5), sample(20_000, 6, 6), sample(10_000, 7, 7)],
    });
    h.deliver('history', { samples: [sample(10_000, 99, 99)] });
    expect(h.stat('CPU · 5 min')).toBe('7 %');
    expect(h.path('cpu').split(' L')).toHaveLength(3);
  });

  it('rejects malformed payloads', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const h = harness();
    mountSection(h.target, h.ctx);
    for (const bad of [
      null,
      'x',
      {},
      { samples: 'x' },
      { samples: [{ t: T0, cpu: 500, ram: 1 }, { t: 'a', cpu: 1, ram: 1 }, null] },
    ]) {
      h.deliver('history', bad);
    }
    expect(h.path('cpu')).toBe('');
    expect(h.stat('CPU · 5 min')).toBe('—');
    // Invalid entries are dropped, valid ones kept.
    h.deliver('history', {
      samples: [{ t: T0, cpu: 500, ram: 1 }, sample(1000, 8, 9), sample(0, 9, 9)],
    });
    expect(h.stat('CPU · 5 min')).toBe('9 %');
  });

  it('appends live samples after seeding and prunes to five minutes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const h = harness();
    mountSection(h.target, h.ctx);
    h.deliver('history', { samples: [sample(290_000, 10, 10), sample(100_000, 20, 20)] });
    expect(h.path('cpu').split(' L')).toHaveLength(2);
    vi.setSystemTime(T0 + 20_000);
    h.cpu.set({ usage: 50 });
    h.memory.set({ usage: 60 });
    // The 290 s old sample fell out of the window; the live one was added.
    expect(h.path('cpu').split(' L')).toHaveLength(2);
    expect(h.stat('CPU · 5 min')).toBe('50 %');
    expect(h.stat('RAM · 5 min')).toBe('60 %');
    vi.setSystemTime(T0 + 25_000);
    h.cpu.set({ usage: 55 });
    expect(h.path('cpu').split(' L')).toHaveLength(3);
  });

  it('never replies to or requests on its own events', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const h = harness();
    mountSection(h.target, h.ctx);
    h.deliver('history-request', {});
    expect(h.emitted).toHaveLength(1);
  });

  it('releases subscriptions and listeners once on cleanup and ignores later events', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const h = harness();
    const cleanup = mountSection(h.target, h.ctx);
    h.cpu.set({ usage: 40 });
    cleanup();
    cleanup();
    h.cpu.set({ usage: 90 });
    h.deliver('history', { samples: [sample(1000, 1, 1), sample(0, 2, 2)] });
    expect(h.release).toHaveBeenCalledTimes(2);
    expect(h.listeners.get('history')?.size ?? 0).toBe(0);
    expect(h.stat('CPU · 5 min')).toBe('40 %');
  });
});
