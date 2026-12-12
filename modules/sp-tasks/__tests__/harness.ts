// In-memory Super Productivity for the sp-tasks tests: answers GET /tasks?tagId=TODAY, GET /status
// and PATCH /tasks/:id through a `ctx.http` stand-in, and records every call.
import { vi } from 'vitest';
import { renderIcon } from '../../../core/icons/render';
import { createScheduler } from '../../../core/runtime/scheduler';
import { writable } from '../../../core/runtime/store';
import type { HttpRequest, HttpResponse } from '../../../core/sdk/types';

export const MIN = 60_000;
/** Local 21 Nov 2026 at h:m (tests run with local clock times, like the bar). */
export const at = (h: number, m: number): number => new Date(2026, 10, 21, h, m).getTime();
export const NOW = at(18, 20);

export interface FakeTask {
  id: string;
  title: string;
  isDone: boolean;
  dueWithTime: number | null;
  timeEstimate: number;
  repeatCfgId?: string;
}

/** The prototype's evening. */
export function evening(): FakeTask[] {
  const t = (
    id: string,
    title: string,
    h: number,
    m: number,
    est: number,
    routine = false,
  ): FakeTask => ({
    id,
    title,
    isDone: false,
    dueWithTime: at(h, m),
    timeEstimate: est * MIN,
    ...(routine ? { repeatCfgId: `r-${id}` } : {}),
  });
  return [
    t('report', 'Quarterly report', 17, 30, 60),
    t('review', 'Review backup PR', 18, 30, 20),
    t('washer', 'Start the washer', 19, 0, 10, true),
    t('cook', 'Cook dinner', 19, 45, 30, true),
    t('dinner', 'Dinner', 20, 15, 30, true),
    t('hang', 'Hang the laundry', 20, 50, 15, true),
  ];
}

export function fakeSp(tasks: FakeTask[] = evening()) {
  const state = { tasks, down: false as false | string, failPatch: null as string | null };
  const calls: HttpRequest[] = [];
  const reply = (data: unknown, status = 200): HttpResponse<unknown> => ({
    status,
    ok: true,
    data: { ok: true, data },
  });
  const http = vi.fn((req: HttpRequest): Promise<HttpResponse<unknown>> => {
    calls.push(req);
    if (state.down) return Promise.resolve({ status: 0, ok: false, data: null, error: state.down });
    const path = new URL(req.url).pathname;
    if (path === '/status') return Promise.resolve(reply({ todayStr: '2026-11-21' }));
    if (path === '/tasks') return Promise.resolve(reply(state.tasks.map((t) => ({ ...t }))));
    const id = decodeURIComponent(path.replace('/tasks/', ''));
    const task = state.tasks.find((t) => t.id === id);
    if (req.method === 'PATCH' && task && state.failPatch !== id) {
      Object.assign(task, req.body);
      return Promise.resolve(reply({ ...task }));
    }
    return Promise.resolve({
      status: 404,
      ok: false,
      data: { ok: false, error: { code: 'TASK_NOT_FOUND' } },
      error: 'http_404',
    });
  });
  return { state, calls, http };
}

export function fakeCtx(
  http: ReturnType<typeof fakeSp>['http'],
  settings: Record<string, unknown> = {},
) {
  const scheduler = createScheduler({ visible: writable(true) });
  const listeners = new Set<(v: unknown) => void>();
  let value: Record<string, unknown> = settings;
  return {
    ctx: {
      http: http as never,
      schedule: (everyMs: number, fn: () => void | Promise<void>) =>
        scheduler.schedule(everyMs, fn),
      settings: {
        get: <T = unknown>() => value as T,
        onChange: (cb: (v: unknown) => void) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
      icons: { render: renderIcon },
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      openPanel: vi.fn(),
    },
    setSettings(next: Record<string, unknown>) {
      value = next;
      for (const cb of listeners) cb(next);
    },
    scheduler,
  };
}
