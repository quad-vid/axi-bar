import { describe, expect, it, vi } from 'vitest';
import type { SecretRead } from '../secrets/store';
import type { HttpRequest } from '../sdk/types';
import { createHttpClient, normalizeOrigins, type FetchLike } from './http';

const ORIGIN = 'http://127.0.0.1:8317';
const KEY = 'sk-SUPER-SECRET';

function res(status: number, body: string): Response {
  return new Response(status === 204 ? null : body, { status });
}

function setup(
  fetchImpl: FetchLike,
  opts: {
    maxConcurrent?: number;
    maxQueued?: number;
    maxResponseBytes?: number;
    secretNames?: string[];
    origins?: string[];
  } = {},
) {
  const fetchMock = vi.fn(fetchImpl);
  const reads: SecretRead[] = [];
  const get = vi.fn<(n: string) => Promise<SecretRead>>(() =>
    Promise.resolve(reads.shift() ?? { ok: true, value: KEY }),
  );
  const invalidate = vi.fn<(n: string) => void>();
  const log = { warn: vi.fn<(m: string) => void>() };
  const http = createHttpClient({
    moduleId: 'quota',
    origins: opts.origins ?? [ORIGIN],
    secretNames: opts.secretNames ?? ['cpa-management-key'],
    secrets: { get, invalidate },
    fetch: fetchMock,
    log,
    ...(opts.maxConcurrent === undefined ? {} : { maxConcurrent: opts.maxConcurrent }),
    ...(opts.maxQueued === undefined ? {} : { maxQueued: opts.maxQueued }),
    ...(opts.maxResponseBytes === undefined ? {} : { maxResponseBytes: opts.maxResponseBytes }),
  });
  return { http, fetchMock, get, invalidate, log, reads };
}
const headersOf = (init: RequestInit | undefined): Record<string, string> =>
  (init?.headers ?? {}) as Record<string, string>;

describe('http client', () => {
  it.each([
    'http://127.0.0.1:9999/x',
    'https://127.0.0.1:8317/x',
    'http://evil.test/',
    'nope',
    'http://u:p@127.0.0.1:8317/',
  ])('forbidden_origin without network for %s', async (url) => {
    const { http, fetchMock } = setup(() => Promise.resolve(res(200, '{}')));
    await expect(http({ url })).resolves.toEqual({
      status: 0,
      ok: false,
      data: null,
      error: 'forbidden_origin',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forbids everything when permissions.http is empty', async () => {
    const fetchMock = vi.fn<FetchLike>();
    const http = createHttpClient({
      moduleId: 'm',
      origins: [],
      secretNames: [],
      fetch: fetchMock,
      log: { warn: vi.fn() },
    });
    expect((await http({ url: ORIGIN })).error).toBe('forbidden_origin');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('GET with query, parsed JSON and no secret header', async () => {
    const { http, fetchMock } = setup(() => Promise.resolve(res(200, '{"a":1}')));
    const out = await http<{ a: number }>({
      url: `${ORIGIN}/v1/x?z=1`,
      query: { q: 'ñ &', n: '2' },
    });
    expect(out).toEqual({ status: 200, ok: true, data: { a: 1 } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${ORIGIN}/v1/x?z=1&q=%C3%B1+%26&n=2`);
    expect(init.method).toBe('GET');
    expect(headersOf(init)).toEqual({});
    expect(init.redirect).toBe('error');
  });

  it('POST sends a JSON body with content-type', async () => {
    const { http, fetchMock } = setup(() => Promise.resolve(res(200, '{}')));
    await http({ url: `${ORIGIN}/p`, method: 'POST', body: { k: 'v' } });
    const init = fetchMock.mock.calls[0]![1];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"k":"v"}');
    expect(headersOf(init)['Content-Type']).toBe('application/json');
  });

  it('adds the bearer header and never returns it', async () => {
    const { http, fetchMock, get } = setup(() => Promise.resolve(res(200, '{"ok":true}')));
    const out = await http({ url: `${ORIGIN}/s`, secret: 'cpa-management-key' });
    expect(get).toHaveBeenCalledWith('cpa-management-key');
    expect(headersOf(fetchMock.mock.calls[0]![1]).Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(Object.keys(out).sort()).toEqual(['data', 'ok', 'status']);
  });

  it('forbidden_secret: not declared, never read, no request', async () => {
    const { http, fetchMock, get } = setup(() => Promise.resolve(res(200, '{}')));
    const out = await http({ url: `${ORIGIN}/s`, secret: 'other' });
    expect(out.error).toBe('forbidden_secret');
    expect(get).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('secret_missing: no request', async () => {
    const { http, fetchMock, reads } = setup(() => Promise.resolve(res(200, '{}')));
    reads.push({ ok: false, error: 'secret_missing' });
    expect(await http({ url: `${ORIGIN}/s`, secret: 'cpa-management-key' })).toEqual({
      status: 0,
      ok: false,
      data: null,
      error: 'secret_missing',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('network: fetch rejection, with the error text masked in the log', async () => {
    const { http, log } = setup(() =>
      Promise.reject(new Error(`boom Authorization: Bearer ${KEY}`)),
    );
    expect(await http({ url: ORIGIN, secret: 'cpa-management-key' })).toEqual({
      status: 0,
      ok: false,
      data: null,
      error: 'network',
    });
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain(KEY);
  });

  it('timeout: aborts via AbortController', async () => {
    vi.useFakeTimers();
    try {
      const { http } = setup(
        (_u, init) =>
          new Promise((_r, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      );
      const pending = http({ url: ORIGIN, timeoutMs: 500 });
      await vi.advanceTimersByTimeAsync(499);
      let settled = false;
      void pending.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({ status: 0, ok: false, data: null, error: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('timeout defaults to 10000 and clamps to 30000', async () => {
    vi.useFakeTimers();
    try {
      const abortAfter = async (timeoutMs: number | undefined): Promise<number> => {
        const { http } = setup(
          (_u, init) =>
            new Promise((_r, reject) => {
              init.signal?.addEventListener('abort', () => reject(new Error('a')));
            }),
        );
        const start = Date.now();
        const p = http({ url: ORIGIN, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
        await vi.runAllTimersAsync();
        await p;
        return Date.now() - start;
      };
      expect(await abortAfter(undefined)).toBe(10000);
      expect(await abortAfter(999_999)).toBe(30000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('http_500 keeps parsed JSON, or null when it is not JSON', async () => {
    const a = setup(() => Promise.resolve(res(500, '{"error":"x"}')));
    expect(await a.http({ url: ORIGIN })).toEqual({
      status: 500,
      ok: false,
      data: { error: 'x' },
      error: 'http_500',
    });
    const b = setup(() => Promise.resolve(res(500, '<html>')));
    expect(await b.http({ url: ORIGIN })).toEqual({
      status: 500,
      ok: false,
      data: null,
      error: 'http_500',
    });
  });

  it('invalid_json on 2xx; 204 and empty bodies are data null', async () => {
    const a = setup(() => Promise.resolve(res(200, 'not json')));
    expect(await a.http({ url: ORIGIN })).toEqual({
      status: 200,
      ok: false,
      data: null,
      error: 'invalid_json',
    });
    const b = setup(() => Promise.resolve(res(204, '')));
    expect(await b.http({ url: ORIGIN })).toEqual({ status: 204, ok: true, data: null });
    const c = setup(() => Promise.resolve(res(200, '')));
    expect(await c.http({ url: ORIGIN })).toEqual({ status: 200, ok: true, data: null });
  });

  it('401 → invalidate → re-read → retry once → success', async () => {
    const statuses = [401, 200];
    const { http, fetchMock, invalidate, get, reads } = setup(() => {
      const s = statuses.shift()!;
      return Promise.resolve(res(s, '{"v":1}'));
    });
    reads.push({ ok: true, value: 'old' }, { ok: true, value: 'new' });
    const out = await http({ url: ORIGIN, secret: 'cpa-management-key' });
    expect(out).toEqual({ status: 200, ok: true, data: { v: 1 } });
    expect(invalidate).toHaveBeenCalledWith('cpa-management-key');
    expect(get).toHaveBeenCalledTimes(2);
    expect(headersOf(fetchMock.mock.calls[0]![1]).Authorization).toBe('Bearer old');
    expect(headersOf(fetchMock.mock.calls[1]![1]).Authorization).toBe('Bearer new');
  });

  it('401 twice → http_401, exactly two requests', async () => {
    const { http, fetchMock, reads } = setup(() => Promise.resolve(res(401, '{}')));
    reads.push({ ok: true, value: 'k1' }, { ok: true, value: 'k2' });
    const out = await http({ url: ORIGIN, secret: 'cpa-management-key' });
    expect(out.error).toBe('http_401');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('401 without a secret is not retried', async () => {
    const { http, fetchMock } = setup(() => Promise.resolve(res(401, '{}')));
    expect((await http({ url: ORIGIN })).error).toBe('http_401');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('caps concurrency per module and queues the rest', async () => {
    const resolvers: (() => void)[] = [];
    let running = 0;
    let peak = 0;
    const { http, fetchMock } = setup(
      () => {
        running++;
        peak = Math.max(peak, running);
        return new Promise<Response>((r) =>
          resolvers.push(() => {
            running--;
            r(res(200, '{}'));
          }),
        );
      },
      { maxConcurrent: 2 },
    );
    const all = Array.from({ length: 5 }, () => http({ url: ORIGIN }));
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    while (resolvers.length > 0 || fetchMock.mock.calls.length < 5) {
      resolvers.shift()?.();
      await new Promise((r) => setImmediate(r));
    }
    expect((await Promise.all(all)).every((r) => r.ok)).toBe(true);
    expect(peak).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('invalid_request: method whitelist, null req, bad query, unserializable body; no network', async () => {
    const { http, fetchMock } = setup(() => Promise.resolve(res(200, '{}')));
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const bad = [
      { url: ORIGIN, method: 'DELETE' },
      null,
      undefined,
      { url: 5 },
      { url: ORIGIN, query: { a: 1 } },
      { url: ORIGIN, query: 'x' },
      { url: ORIGIN, method: 'POST', body: circular },
      { url: ORIGIN, method: 'POST', body: () => 1 },
      { url: ORIGIN, method: 'POST', body: 10n },
      { url: ORIGIN, secret: 7 },
    ] as unknown as HttpRequest[];
    for (const req of bad) {
      expect(await http(req)).toEqual({
        status: 0,
        ok: false,
        data: null,
        error: 'invalid_request',
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never rejects even when fetch throws synchronously', async () => {
    const { http } = setup(() => {
      throw new Error('sync');
    });
    expect((await http({ url: ORIGIN })).error).toBe('network');
  });

  it('too_large: bodies over the cap, by content-length or by streamed size', async () => {
    const a = setup(() => Promise.resolve(res(200, 'x'.repeat(50))), { maxResponseBytes: 10 });
    expect((await a.http({ url: ORIGIN })).error).toBe('too_large');
    const b = setup(
      () =>
        Promise.resolve(
          new Response('"' + 'y'.repeat(50) + '"', { headers: { 'content-length': '999999' } }),
        ),
      { maxResponseBytes: 10 },
    );
    expect((await b.http({ url: ORIGIN })).error).toBe('too_large');
    const c = setup(() => Promise.resolve(res(200, '"ok"')), { maxResponseBytes: 10 });
    expect((await c.http<string>({ url: ORIGIN })).data).toBe('ok');
  });

  it('busy: a full queue rejects immediately', async () => {
    const resolvers: (() => void)[] = [];
    const { http } = setup(
      () => new Promise<Response>((r) => resolvers.push(() => r(res(200, '{}')))),
      { maxConcurrent: 1, maxQueued: 2 },
    );
    const first = http({ url: ORIGIN });
    const q1 = http({ url: ORIGIN });
    const q2 = http({ url: ORIGIN });
    const over = await http({ url: ORIGIN });
    expect(over).toEqual({ status: 0, ok: false, data: null, error: 'busy' });
    while (resolvers.length > 0) {
      resolvers.shift()?.();
      await new Promise((r) => setImmediate(r));
    }
    await Promise.all([first, q1, q2]);
  });

  it('redacts the exact token in the response text before parsing', async () => {
    const { http } = setup(() => Promise.resolve(res(200, `{"echo":"${KEY}","n":1}`)));
    const out = await http<{ echo: string }>({ url: ORIGIN, secret: 'cpa-management-key' });
    expect(out.data?.echo).toBe('[redacted]');
    expect(JSON.stringify(out)).not.toContain(KEY);
    const err = setup(() => Promise.resolve(res(500, `{"detail":"bad ${KEY}"}`)));
    const e = await err.http({ url: ORIGIN, secret: 'cpa-management-key' });
    expect(JSON.stringify(e)).not.toContain(KEY);
  });

  it('masks the exact token in log strings even without a recognisable shape', async () => {
    const { http, log } = setup(() => Promise.reject(new Error(`proxy said ${KEY} is bad`)));
    await http({ url: ORIGIN, secret: 'cpa-management-key' });
    expect(log.warn).toHaveBeenCalled();
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain(KEY);
  });

  it('normalizes manifest origins (case, default port, trailing slash) and ignores invalid ones once', async () => {
    const { http, fetchMock, log } = setup(() => Promise.resolve(res(200, '{}')), {
      origins: ['HTTP://LOCALHOST:80/', 'https://Example.com:443', 'not a url', 'ftp://x.test'],
    });
    expect((await http({ url: 'http://localhost/a' })).ok).toBe(true);
    expect((await http({ url: 'https://example.com/b' })).ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenCalledTimes(2); // one per invalid entry
    expect(normalizeOrigins(['http://A.test:8080/x'], () => undefined)).toEqual(
      new Set(['http://a.test:8080']),
    );
  });

  it('401 re-read returning the same token is not retried', async () => {
    const { http, fetchMock, reads } = setup(() => Promise.resolve(res(401, '{}')));
    reads.push({ ok: true, value: 'same' }, { ok: true, value: 'same' });
    const out = await http({ url: ORIGIN, secret: 'cpa-management-key' });
    expect(out.error).toBe('http_401');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('concurrent 401s share one re-read (one invalidate)', async () => {
    const statuses = new Map<string, number>();
    const { http, invalidate, get, reads } = setup((_u, init) => {
      const auth = (init.headers as Record<string, string>).Authorization ?? '';
      statuses.set(auth, (statuses.get(auth) ?? 0) + 1);
      return Promise.resolve(res(auth === 'Bearer old' ? 401 : 200, '{}'));
    });
    reads.push({ ok: true, value: 'old' }, { ok: true, value: 'old' }, { ok: true, value: 'new' });
    const [a, b] = await Promise.all([
      http({ url: ORIGIN, secret: 'cpa-management-key' }),
      http({ url: ORIGIN, secret: 'cpa-management-key' }),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(3);
  });
});

describe('http client: native helper origins (permissions.httpNative)', () => {
  const SP = 'http://127.0.0.1:3876';
  const ok = (stdout: string, code = 0) => Promise.resolve({ code, stdout });

  function native(
    helperImpl: (args: readonly string[]) => Promise<{ code: number; stdout: string }>,
  ) {
    const helper = vi.fn(helperImpl);
    const fetchMock = vi.fn<FetchLike>();
    const get = vi.fn<(n: string) => Promise<SecretRead>>();
    const log = { warn: vi.fn<(m: string) => void>() };
    const http = createHttpClient({
      moduleId: 'sp-tasks',
      origins: [SP, ORIGIN],
      nativeOrigins: [SP],
      secretNames: ['sp-api-token'],
      secrets: { get, invalidate: vi.fn() },
      fetch: fetchMock,
      helper,
      log,
    });
    return { http, helper, fetchMock, get, log };
  }

  it('sends GET through the helper, never fetch, and never reads the secret in the webview', async () => {
    const { http, helper, fetchMock, get } = native(() =>
      ok('{"status":200,"body":"{\\"ok\\":true,\\"data\\":[1]}"}'),
    );
    const r = await http({ url: `${SP}/tasks`, query: { tagId: 'TODAY' }, secret: 'sp-api-token' });
    expect(r).toEqual({ status: 200, ok: true, data: { ok: true, data: [1] } });
    expect(helper).toHaveBeenCalledWith([
      'sp-tasks',
      'GET',
      `${SP}/tasks?tagId=TODAY`,
      'sp-api-token',
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('sends PATCH with the JSON body as UTF-8 base64, and "-" without a secret', async () => {
    const { http, helper } = native(() => ok('{"status":200,"body":"{}"}'));
    await http({ url: `${SP}/tasks/a_B-1`, method: 'PATCH', body: { title: 'ñ' } });
    const args = helper.mock.calls[0]![0];
    expect(args.slice(0, 4)).toEqual(['sp-tasks', 'PATCH', `${SP}/tasks/a_B-1`, '-']);
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(args[4]!), (c) => c.charCodeAt(0)),
    );
    expect(JSON.parse(decoded)).toEqual({ title: 'ñ' });
  });

  it('keeps using fetch for the other origins', async () => {
    const { http, helper, fetchMock } = native(() => ok('{}'));
    fetchMock.mockResolvedValue(res(200, '{}'));
    await http({ url: `${ORIGIN}/x` });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(helper).not.toHaveBeenCalled();
  });

  it('maps HTTP errors like fetch does', async () => {
    const { http } = native(() =>
      ok('{"status":404,"body":"{\\"ok\\":false,\\"error\\":{\\"code\\":\\"TASK_NOT_FOUND\\"}}"}'),
    );
    expect(await http({ url: `${SP}/tasks/x`, method: 'PATCH', body: {} })).toEqual({
      status: 404,
      ok: false,
      data: { ok: false, error: { code: 'TASK_NOT_FOUND' } },
      error: 'http_404',
    });
  });

  it.each([
    ['{"status":0,"error":"secret_missing"}', 0, 'secret_missing'],
    ['{"status":0,"error":"timeout"}', 0, 'timeout'],
    ['{"status":0,"error":"something new"}', 0, 'network'],
    ['not json', 0, 'network'],
    ['', 2, 'network'],
    ['{"status":"200"}', 0, 'network'],
  ])('answer %j (exit %i) → %s', async (stdout, code, error) => {
    const { http } = native(() => ok(stdout, code));
    expect((await http({ url: `${SP}/health` })).error).toBe(error);
  });

  it('answers invalid_json for a 2xx body that is not JSON', async () => {
    const { http } = native(() => ok('{"status":200,"body":"<html>"}'));
    expect((await http({ url: `${SP}/health` })).error).toBe('invalid_json');
  });

  it('answers network when the helper throws, without leaking the message raw', async () => {
    const { http, log } = native(() => Promise.reject(new Error('spawn failed')));
    expect((await http({ url: `${SP}/health` })).error).toBe('network');
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('native helper failed'));
  });

  it('rejects targets the helper rule would refuse, and bodies over the cap', async () => {
    const { http, helper } = native(() => ok('{"status":200,"body":"{}"}'));
    expect((await http({ url: `${SP}/a'b` })).error).toBe('invalid_request');
    expect(
      (await http({ url: `${SP}/x`, method: 'PATCH', body: { n: 'x'.repeat(7000) } })).error,
    ).toBe('too_large');
    expect(helper).not.toHaveBeenCalled();
  });

  it('still forbids undeclared secrets before calling the helper', async () => {
    const { http, helper } = native(() => ok('{}'));
    expect((await http({ url: `${SP}/x`, secret: 'other' })).error).toBe('forbidden_secret');
    expect(helper).not.toHaveBeenCalled();
  });

  it('answers not_available without a helper, and too_large for a huge answer', async () => {
    const plain = createHttpClient({
      moduleId: 'm',
      origins: [SP],
      nativeOrigins: [SP],
      secretNames: [],
      fetch: vi.fn<FetchLike>(),
      log: { warn: vi.fn() },
    });
    expect((await plain({ url: `${SP}/x` })).error).toBe('not_available');
    const big = createHttpClient({
      moduleId: 'm',
      origins: [SP],
      nativeOrigins: [SP],
      secretNames: [],
      fetch: vi.fn<FetchLike>(),
      helper: () => ok(JSON.stringify({ status: 200, body: 'x'.repeat(50) })),
      maxResponseBytes: 10,
      log: { warn: vi.fn() },
    });
    expect((await big({ url: `${SP}/x` })).error).toBe('too_large');
  });
});
