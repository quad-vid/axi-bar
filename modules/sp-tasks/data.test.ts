import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest, HttpResponse } from '../../core/sdk/types';
import {
  BACKOFF_MS,
  CACHE_KEY,
  EMPTY,
  IGNORED_KEY,
  ORIGIN,
  SECRET_NAME,
  STATUS_EVERY_MS,
  classify,
  createClient,
  dayOf,
  ignore,
  isDue,
  localDay,
  readCache,
  readIgnored,
  todaysTasks,
  watchCache,
  writeCache,
  type CacheEntry,
} from './data';

const dir = join(import.meta.dirname, '..', '..', 'tests', 'fixtures', 'sp-tasks');
const load = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const T0 = new Date(2026, 10, 21, 18, 20).getTime();
const REFRESH = 30_000;

const ok = (data: unknown, status = 200): HttpResponse<unknown> => ({ status, ok: true, data });
const fail = (error: string, status = 0, data: unknown = null): HttpResponse<unknown> => ({
  status,
  ok: false,
  data,
  error,
});

function client(answer: (req: HttpRequest) => HttpResponse<unknown>, at = () => T0) {
  const http = vi.fn((req: HttpRequest) => Promise.resolve(answer(req)));
  const log = { warn: vi.fn<(m: string) => void>() };
  const c = createClient({ http: http as never, log, now: at, refreshMs: () => REFRESH });
  return { c, http, log };
}
const route = (req: HttpRequest): string => new URL(req.url).pathname;
const spAnswer = (req: HttpRequest): HttpResponse<unknown> =>
  route(req) === '/status' ? ok(load('status.json')) : ok(load('today-tasks.json'));

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('classify', () => {
  it.each([
    [fail('secret_missing'), 'token'],
    [fail('http_401', 401), 'unauthorized'],
    [fail('http_503', 503, { ok: false, error: { code: 'API_DISABLED' } }), 'disabled'],
    [fail('http_503', 503, { ok: false, error: { code: 'APP_NOT_READY' } }), 'not_ready'],
    [fail('http_503', 503, null), 'error'],
    [fail('network'), 'offline'],
    [fail('timeout'), 'offline'],
    [fail('http_404', 404, { ok: false, error: { code: 'TASK_NOT_FOUND' } }), 'error'],
    [fail('forbidden_origin'), 'error'],
  ] as const)('%j → %s', (res, code) => {
    expect(classify(res)).toBe(code);
  });
});

describe('isDue', () => {
  const at = (patch: Partial<CacheEntry>): CacheEntry => ({ ...EMPTY, ...patch });

  it('is due on first use, after the shared interval, or when the clock went back', () => {
    expect(isDue(EMPTY, T0, REFRESH)).toBe(true);
    expect(isDue(at({ tried: T0 }), T0 + REFRESH * 0.8 - 1, REFRESH)).toBe(false);
    expect(isDue(at({ tried: T0 }), T0 + REFRESH * 0.8, REFRESH)).toBe(true);
    expect(isDue(at({ tried: T0 }), T0 - 1, REFRESH)).toBe(true);
  });

  it('backs off 1, 2 and then 5 minutes while SP fails', () => {
    for (const [failures, wait] of [
      [1, BACKOFF_MS[0]],
      [2, BACKOFF_MS[1]],
      [3, BACKOFF_MS[2]],
      [9, BACKOFF_MS[2]],
    ] as const) {
      const e = at({ tried: T0, failure: 'offline', failures });
      expect(isDue(e, T0 + wait - 1, REFRESH)).toBe(false);
      expect(isDue(e, T0 + wait, REFRESH)).toBe(true);
    }
  });
});

describe('shared cache', () => {
  it('round-trips and survives garbage', () => {
    expect(readCache()).toBeNull();
    const entry: CacheEntry = {
      ...EMPTY,
      at: 5,
      tried: 6,
      todayStr: '2026-11-21',
      failure: 'offline',
      failures: 2,
    };
    writeCache(entry);
    expect(readCache()).toEqual(entry);
    localStorage.setItem(CACHE_KEY, '{nope');
    expect(readCache()).toBeNull();
    localStorage.setItem(CACHE_KEY, '[1]');
    expect(readCache()).toBeNull();
    localStorage.setItem(CACHE_KEY, '{"at":-4,"failure":"weird","failures":"x","todayStr":"bad"}');
    expect(readCache()).toEqual(EMPTY);
  });

  it('tells other windows about cache and ignore-list changes', () => {
    const receive = vi.fn();
    const off = watchCache(window, receive);
    window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY }));
    window.dispatchEvent(new StorageEvent('storage', { key: IGNORED_KEY }));
    off();
    window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY }));
    expect(receive).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenLastCalledWith(EMPTY);
  });

  it('keeps working when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(() => {
      writeCache(EMPTY);
    }).not.toThrow();
    expect(ignore('2026-11-21', 'a')).toEqual(['a']);
  });
});

describe('days and the ignore list', () => {
  it('uses SP todayStr, else the local date', () => {
    expect(localDay(T0)).toBe('2026-11-21');
    expect(dayOf({ ...EMPTY, todayStr: '2026-11-20' }, T0)).toBe('2026-11-20');
    expect(dayOf(EMPTY, T0)).toBe('2026-11-21');
  });

  it('drops tasks read on another local day', () => {
    const tasks = [
      {
        id: 'a',
        title: 'A',
        isDone: false,
        dueWithTime: T0,
        timeEstimate: 0,
        repeatCfgId: null,
        parentId: null,
      },
    ];
    expect(todaysTasks({ ...EMPTY, at: T0, tasks }, T0)).toEqual(tasks);
    expect(todaysTasks({ ...EMPTY, at: T0 - 86_400_000, tasks }, T0)).toEqual([]);
    expect(
      todaysTasks({ ...EMPTY, at: T0 - 86_400_000, tasks, todayStr: '2026-11-21' }, T0),
    ).toEqual(tasks);
    expect(todaysTasks(EMPTY, T0)).toEqual([]);
  });

  it('stores ignored ids per day', () => {
    expect(readIgnored('2026-11-21')).toEqual([]);
    ignore('2026-11-21', 'a');
    expect(ignore('2026-11-21', 'b')).toEqual(['a', 'b']);
    expect(readIgnored('2026-11-21')).toEqual(['a', 'b']);
    expect(readIgnored('2026-11-22')).toEqual([]);
    localStorage.setItem(IGNORED_KEY, '{bad');
    expect(readIgnored('2026-11-21')).toEqual([]);
  });
});

describe('client.refresh', () => {
  it('reads today and the status, with the secret, and shares the result', async () => {
    const { c, http } = client(spAnswer);
    const entry = await c.refresh();
    expect(http).toHaveBeenCalledWith({
      url: `${ORIGIN}/tasks`,
      query: { tagId: 'TODAY' },
      secret: SECRET_NAME,
    });
    expect(http).toHaveBeenCalledWith({ url: `${ORIGIN}/status`, secret: SECRET_NAME });
    expect(entry).toMatchObject({
      at: T0,
      tried: T0,
      todayStr: '2026-11-21',
      statusAt: T0,
      failure: null,
      failures: 0,
    });
    expect(entry.tasks).toHaveLength(8);
    expect(readCache()).toEqual(entry);
  });

  it('skips the read when another window read recently, unless forced', async () => {
    writeCache({ ...EMPTY, at: T0 - 1000, tried: T0 - 1000, statusAt: T0 - 1000 });
    const { c, http } = client(spAnswer);
    expect((await c.refresh()).at).toBe(T0 - 1000);
    expect(http).not.toHaveBeenCalled();
    await c.refresh({ force: true });
    expect(http).toHaveBeenCalledTimes(1); // status is still fresh
  });

  it('records failures and backs off', async () => {
    let t = T0;
    const { c, http, log } = client(
      () => fail('network'),
      () => t,
    );
    expect(await c.refresh()).toMatchObject({ failure: 'offline', failures: 1, at: 0 });
    t += 30_000;
    await c.refresh();
    expect(http).toHaveBeenCalledTimes(1);
    t = T0 + BACKOFF_MS[0];
    expect(await c.refresh()).toMatchObject({ failures: 2 });
    expect(log.warn).toHaveBeenCalledWith('sp-tasks: tasks failed (network)');
  });

  it('keeps the last good tasks when a later read fails', async () => {
    let t = T0;
    let down = false;
    const { c } = client(
      (req) => (down ? fail('network') : spAnswer(req)),
      () => t,
    );
    await c.refresh();
    down = true;
    t += REFRESH;
    const entry = await c.refresh();
    expect(entry.failure).toBe('offline');
    expect(entry.tasks).toHaveLength(8);
    expect(entry.at).toBe(T0);
  });

  it('re-reads the status only every hour and tolerates its failure', async () => {
    let t = T0;
    const { c, http } = client(
      (req) => (route(req) === '/status' ? fail('http_500', 500) : spAnswer(req)),
      () => t,
    );
    expect((await c.refresh()).todayStr).toBeNull();
    t += REFRESH;
    await c.refresh();
    expect(http.mock.calls.filter(([r]) => route(r) === '/status')).toHaveLength(1);
    t = T0 + STATUS_EVERY_MS;
    await c.refresh();
    expect(http.mock.calls.filter(([r]) => route(r) === '/status')).toHaveLength(2);
  });
});

describe('client.patch', () => {
  it('sends each patch without the id, in order', async () => {
    const { c, http } = client(() => ok({ ok: true }));
    const r = await c.patch([
      { id: 'a', timeEstimate: 1200000 },
      { id: 'b c', dueWithTime: 5 },
    ]);
    expect(r).toEqual({ applied: 2, failure: null });
    expect(http.mock.calls.map(([req]) => req)).toEqual([
      {
        url: `${ORIGIN}/tasks/a`,
        method: 'PATCH',
        secret: SECRET_NAME,
        body: { timeEstimate: 1200000 },
      },
      {
        url: `${ORIGIN}/tasks/b%20c`,
        method: 'PATCH',
        secret: SECRET_NAME,
        body: { dueWithTime: 5 },
      },
    ]);
  });

  it('stops at the first failure', async () => {
    const { c, http } = client((req) =>
      route(req) === '/tasks/b' ? fail('http_404', 404) : ok({}),
    );
    expect(
      await c.patch([
        { id: 'a', isDone: true },
        { id: 'b', dueWithTime: 1 },
        { id: 'c', dueWithTime: 2 },
      ]),
    ).toEqual({
      applied: 1,
      failure: 'error',
    });
    expect(http).toHaveBeenCalledTimes(2);
  });
});
