import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScheduler } from './scheduler';
import { writable } from './store';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A task that takes `ms` and records concurrency. */
function tracker(ms: number) {
  const state = { running: 0, max: 0, runs: new Map<string, number>(), overlap: false };
  const running = new Set<string>();
  const task = (id: string) => async () => {
    if (running.has(id)) state.overlap = true;
    running.add(id);
    state.running += 1;
    state.max = Math.max(state.max, state.running);
    state.runs.set(id, (state.runs.get(id) ?? 0) + 1);
    await new Promise((r) => setTimeout(r, ms));
    state.running -= 1;
    running.delete(id);
  };
  return { state, task };
}

describe('scheduler.run (script queue)', () => {
  it('6 modules at 1 s never exceed 2 concurrent runs', async () => {
    const visible = writable(true);
    const s = createScheduler({ visible });
    const t = tracker(700);
    for (let i = 0; i < 6; i++) s.run(`m${String(i)}`, 1000, t.task(`m${String(i)}`));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.state.max).toBe(2);
    expect(t.state.runs.size).toBe(6);
    for (const count of t.state.runs.values()) expect(count).toBeGreaterThan(3);
    s.dispose();
  });

  it('never runs the same module twice at once even when the task outlasts the interval', async () => {
    const s = createScheduler({ visible: writable(true) });
    const t = tracker(3500);
    s.run('slow', 1000, t.task('slow'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.state.overlap).toBe(false);
    expect(t.state.runs.get('slow')).toBeGreaterThanOrEqual(3);
    s.dispose();
  });

  it('clamps intervals below 1000 ms and keeps runs of one module >= 1 s apart', async () => {
    const s = createScheduler({ visible: writable(true) });
    const starts: number[] = [];
    s.run('fast', 10, () => {
      starts.push(Date.now());
      return Promise.resolve();
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(starts.length).toBeGreaterThanOrEqual(8);
    for (let i = 1; i < starts.length; i++) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(1000);
    }
    s.dispose();
  });

  it('staggers first runs instead of starting every module at once', async () => {
    const s = createScheduler({ visible: writable(true), maxConcurrent: 10 });
    const firstStarts: number[] = [];
    const t0 = Date.now();
    for (let i = 0; i < 4; i++) {
      let first = true;
      s.run(`m${String(i)}`, 1000, () => {
        if (first) firstStarts.push(Date.now() - t0);
        first = false;
        return Promise.resolve();
      });
    }
    await vi.advanceTimersByTimeAsync(1000);
    expect(firstStarts).toHaveLength(4);
    expect(new Set(firstStarts).size).toBe(4);
    s.dispose();
  });

  it('cancel stops future runs and drops a queued run', async () => {
    const s = createScheduler({ visible: writable(true), maxConcurrent: 1 });
    const t = tracker(5000);
    s.run('a', 1000, t.task('a'));
    const cancelB = s.run('b', 1000, t.task('b'));
    await vi.advanceTimersByTimeAsync(1500);
    cancelB();
    cancelB();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.state.runs.get('b') ?? 0).toBeLessThanOrEqual(1);
    const after = t.state.runs.get('a');
    expect(after).toBeGreaterThan(1);
    s.dispose();
  });

  it('cancelling while the task is running prevents rescheduling', async () => {
    const s = createScheduler({ visible: writable(true) });
    const t = tracker(2000);
    const cancel = s.run('a', 1000, t.task('a'));
    await vi.advanceTimersByTimeAsync(500);
    cancel();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.state.runs.get('a')).toBe(1);
    s.dispose();
  });

  it('a failing task reports through onError and keeps running', async () => {
    const onError = vi.fn();
    const s = createScheduler({ visible: writable(true), onError });
    let calls = 0;
    s.run('bad', 1000, () => {
      calls += 1;
      return Promise.reject(new Error('nope'));
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBeGreaterThan(2);
    expect(onError).toHaveBeenCalledWith('bad', expect.any(Error));
    s.dispose();
  });

  it('a synchronous throw is also contained', async () => {
    const onError = vi.fn();
    const s = createScheduler({ visible: writable(true), onError });
    s.run('bad', 1000, () => {
      throw new Error('sync');
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(onError).toHaveBeenCalled();
    s.dispose();
  });

  it('errors are ignored silently without onError', async () => {
    const s = createScheduler({ visible: writable(true) });
    s.run('bad', 1000, () => Promise.reject(new Error('x')));
    await vi.advanceTimersByTimeAsync(2000);
    s.dispose();
  });
});

describe('pause and resume', () => {
  it('starts nothing while hidden and resumes, staggered, when visible again', async () => {
    const visible = writable(true);
    const s = createScheduler({ visible });
    const t = tracker(10);
    for (let i = 0; i < 3; i++) s.run(`m${String(i)}`, 1000, t.task(`m${String(i)}`));
    await vi.advanceTimersByTimeAsync(3000);
    visible.set(false);
    await vi.advanceTimersByTimeAsync(100);
    const frozen = [...t.state.runs.entries()];
    await vi.advanceTimersByTimeAsync(60_000);
    expect([...t.state.runs.entries()]).toEqual(frozen);
    visible.set(true);
    await vi.advanceTimersByTimeAsync(2000);
    for (const [id, count] of frozen) expect(t.state.runs.get(id)).toBeGreaterThan(count);
    s.dispose();
  });

  it('a run in flight when hiding finishes but is not rescheduled until visible', async () => {
    const visible = writable(true);
    const s = createScheduler({ visible });
    const t = tracker(1500);
    s.run('a', 1000, t.task('a'));
    await vi.advanceTimersByTimeAsync(100);
    visible.set(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.state.runs.get('a')).toBe(1);
    expect(t.state.running).toBe(0);
    visible.set(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.state.runs.get('a')).toBe(2);
    s.dispose();
  });

  it('jobs registered while hidden wait for visibility', async () => {
    const visible = writable(false);
    const s = createScheduler({ visible });
    const t = tracker(10);
    s.run('a', 1000, t.task('a'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.state.runs.size).toBe(0);
    visible.set(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(t.state.runs.get('a')).toBe(1);
    s.dispose();
  });

  it('dispose unsubscribes from visibility and stops everything', async () => {
    const visible = writable(true);
    const s = createScheduler({ visible });
    const t = tracker(10);
    s.run('a', 1000, t.task('a'));
    s.schedule(1000, () => undefined);
    await vi.advanceTimersByTimeAsync(2500);
    s.dispose();
    const n = t.state.runs.get('a');
    visible.set(false);
    visible.set(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.state.runs.get('a')).toBe(n);
  });
});

describe('scheduler.schedule (ctx.schedule)', () => {
  it('runs fn every interval, clamped to >= 1000 ms, outside the script queue', async () => {
    const s = createScheduler({ visible: writable(true), maxConcurrent: 1 });
    const t = tracker(5000);
    s.run('script', 1000, t.task('script'));
    const calls: number[] = [];
    const t0 = Date.now();
    s.schedule(50, () => {
      calls.push(Date.now() - t0);
    });
    await vi.advanceTimersByTimeAsync(5500);
    expect(calls.length).toBeGreaterThanOrEqual(4);
    expect(calls.length).toBeLessThanOrEqual(6);
    s.dispose();
  });

  it('never overlaps itself, pauses while hidden and stops on cancel', async () => {
    const visible = writable(true);
    const s = createScheduler({ visible });
    const t = tracker(2500);
    const cancel = s.schedule(1000, t.task('tick'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.state.overlap).toBe(false);
    visible.set(false);
    const n = t.state.runs.get('tick') ?? 0;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.state.runs.get('tick')).toBeLessThanOrEqual(n + 0);
    visible.set(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.state.runs.get('tick')).toBeGreaterThan(n);
    cancel();
    const m = t.state.runs.get('tick');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.state.runs.get('tick')).toBe(m);
    s.dispose();
  });

  it('contains errors from sync and async callbacks', async () => {
    const onError = vi.fn();
    const s = createScheduler({ visible: writable(true), onError });
    s.schedule(1000, () => {
      throw new Error('sync');
    });
    s.schedule(1000, () => Promise.reject(new Error('async')));
    await vi.advanceTimersByTimeAsync(2500);
    expect(onError).toHaveBeenCalledTimes(6);
    s.dispose();
  });
});

describe('injected timers', () => {
  it('uses the supplied clock instead of globals', async () => {
    const pending: { fn: () => void; at: number }[] = [];
    let now = 0;
    const timers = {
      now: () => now,
      setTimeout: (fn: () => void, ms: number) => {
        const entry = { fn, at: now + ms };
        pending.push(entry);
        return entry;
      },
      clearTimeout: (h: unknown) => {
        const i = pending.indexOf(h as (typeof pending)[number]);
        if (i >= 0) pending.splice(i, 1);
      },
    };
    const s = createScheduler({ visible: writable(true), timers });
    const fn = vi.fn(() => Promise.resolve());
    s.run('a', 1000, fn);
    now = 5000;
    pending.splice(0).forEach((e) => {
      e.fn();
    });
    await Promise.resolve();
    expect(fn).toHaveBeenCalledTimes(1);
    s.dispose();
  });
});
