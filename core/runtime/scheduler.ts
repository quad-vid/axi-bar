// Global scheduler (PRD §8): script runs share a queue (max 2 concurrent, >= 1 s apart, staggered
// first runs, never two runs of one module); ctx.schedule callbacks are timers outside the queue.
// Everything pauses while `visible` is false.
import type { Readable } from '../sdk/types';
import { realTimers, type Timers } from './timers';

export const MIN_INTERVAL_MS = 1000;
export const MAX_CONCURRENT = 2;
const STAGGER_STEP_MS = 125;
const STAGGER_SLOTS = 8;

export interface SchedulerOptions {
  visible: Readable<boolean>;
  timers?: Timers;
  maxConcurrent?: number;
  onError?: (id: string, error: unknown) => void;
}

export interface Scheduler {
  /** Queue-managed periodic `script` run. Returns the canceller. */
  run(id: string, everyMs: number, fn: () => void | Promise<void>): () => void;
  /** `ctx.schedule`: periodic callback outside the script queue. Returns the canceller. */
  schedule(everyMs: number, fn: () => void | Promise<void>): () => void;
  dispose(): void;
}

interface Job {
  id: string;
  everyMs: number;
  fn: () => void | Promise<void>;
  queued: boolean;
  timer: unknown;
  running: boolean;
  /** Waiting for visibility, not holding a timer. */
  parked: boolean;
  cancelled: boolean;
}

export function createScheduler(options: SchedulerOptions): Scheduler {
  const timers = options.timers ?? realTimers;
  const maxConcurrent = options.maxConcurrent ?? MAX_CONCURRENT;
  const jobs = new Set<Job>();
  const waiting: Job[] = [];
  let active = 0;
  let visible = true;
  let firstRuns = 0;
  let scheduleSeq = 0;

  const stagger = (n: number): number => (n % STAGGER_SLOTS) * STAGGER_STEP_MS;

  const arm = (job: Job, delay: number): void => {
    job.parked = false;
    job.timer = timers.setTimeout(() => {
      job.timer = null;
      due(job);
    }, delay);
  };

  const due = (job: Job): void => {
    if (job.cancelled) return;
    if (!visible) {
      job.parked = true;
      return;
    }
    if (job.queued) {
      waiting.push(job);
      pump();
    } else {
      void execute(job);
    }
  };

  const pump = (): void => {
    while (visible && active < maxConcurrent) {
      const job = waiting.shift();
      if (!job) return;
      void execute(job);
    }
  };

  const execute = async (job: Job): Promise<void> => {
    const startedAt = timers.now();
    job.running = true;
    if (job.queued) active += 1;
    try {
      await job.fn();
    } catch (error) {
      options.onError?.(job.id, error);
    } finally {
      job.running = false;
      if (job.queued) active -= 1;
    }
    if (!job.cancelled) {
      const elapsed = timers.now() - startedAt;
      // Start-to-start spacing is `everyMs`; an overrunning task rests MIN_INTERVAL_MS before the next run.
      if (visible) arm(job, elapsed >= job.everyMs ? MIN_INTERVAL_MS : job.everyMs - elapsed);
      else job.parked = true;
    }
    pump();
  };

  const add = (id: string, everyMs: number, fn: Job['fn'], queued: boolean): (() => void) => {
    const job: Job = {
      id,
      everyMs: Math.max(everyMs, MIN_INTERVAL_MS),
      fn,
      queued,
      timer: null,
      running: false,
      parked: false,
      cancelled: false,
    };
    jobs.add(job);
    if (visible) arm(job, stagger(firstRuns++));
    else job.parked = true;
    return () => {
      cancel(job);
    };
  };

  const cancel = (job: Job): void => {
    job.cancelled = true;
    jobs.delete(job);
    if (job.timer !== null) timers.clearTimeout(job.timer);
    job.timer = null;
    const i = waiting.indexOf(job);
    if (i >= 0) waiting.splice(i, 1);
  };

  const pause = (): void => {
    waiting.length = 0;
    for (const job of jobs) {
      if (job.timer !== null) {
        timers.clearTimeout(job.timer);
        job.timer = null;
      }
      if (!job.running) job.parked = true;
    }
  };

  const resume = (): void => {
    let n = 0;
    for (const job of jobs) {
      if (job.parked && !job.running) arm(job, stagger(n++));
    }
  };

  const unsubscribe = options.visible.subscribe((value) => {
    if (value === visible) return;
    visible = value;
    if (visible) resume();
    else pause();
  });
  // The first notification is synchronous: honour an initially hidden bar.
  // (subscribe above already applied it when it differed from the default.)

  return {
    run: (id, everyMs, fn) => add(id, everyMs, fn, true),
    schedule(everyMs, fn) {
      scheduleSeq += 1;
      return add(`schedule#${String(scheduleSeq)}`, everyMs, fn, false);
    },
    dispose() {
      unsubscribe();
      for (const job of [...jobs]) cancel(job);
    },
  };
}
