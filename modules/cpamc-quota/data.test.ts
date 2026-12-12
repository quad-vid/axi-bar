import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttp, fail, fixtures, healthWith, ok } from './__tests__/harness';
import {
  CACHE_KEY,
  COOLDOWN_KEY,
  COOLDOWN_MS,
  DEFAULT_BASE,
  clearCache,
  cooldownRemainingMs,
  createClient,
  describeFailure,
  readCache,
  readConfig,
  startCooldown,
  writeCache,
} from './data';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function setup(base = DEFAULT_BASE, refreshSeconds = 120) {
  const http = createHttp();
  const config = { base, refreshMs: refreshSeconds * 1000 };
  const client = createClient({ http: http.http, log }, () => config);
  return { http, client, config };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-17T22:52:33Z'));
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('readConfig', () => {
  it('uses the plugin base and 120 s by default', () => {
    expect(readConfig(undefined)).toEqual({ base: DEFAULT_BASE, refreshMs: 120_000 });
  });

  it('strips a trailing slash and clamps the interval to 60-900 s', () => {
    expect(readConfig({ baseUrl: 'http://127.0.0.1:8317/x/', refreshSeconds: 5 })).toEqual({
      base: 'http://127.0.0.1:8317/x',
      refreshMs: 60_000,
    });
    expect(readConfig({ refreshSeconds: 5000 }).refreshMs).toBe(900_000);
    expect(readConfig({ baseUrl: '  ', refreshSeconds: 'x' })).toEqual({
      base: DEFAULT_BASE,
      refreshMs: 120_000,
    });
  });
});

describe('shared cache', () => {
  it('round-trips { at, quotas, health } under axi-bar:cpamc-quota:cache', () => {
    writeCache({ at: 5, quotas: { a: 1 }, health: null });
    expect(JSON.parse(localStorage.getItem('axi-bar:cpamc-quota:cache') ?? 'null')).toEqual({
      at: 5,
      quotas: { a: 1 },
      health: null,
    });
    expect(CACHE_KEY).toBe('axi-bar:cpamc-quota:cache');
    expect(readCache()).toEqual({ at: 5, quotas: { a: 1 }, health: null });
    clearCache();
    expect(readCache()).toBeNull();
  });

  it.each(['', 'not json', '42', '{"at":"x"}', '{"at":1}', 'null'])('ignores garbage %j', (raw) => {
    localStorage.setItem(CACHE_KEY, raw);
    expect(readCache()).toBeNull();
  });
});

describe('cooldown', () => {
  it('lasts 60 s under axi-bar:cpamc-quota:cooldown and counts down', () => {
    expect(COOLDOWN_KEY).toBe('axi-bar:cpamc-quota:cooldown');
    expect(cooldownRemainingMs()).toBe(0);
    startCooldown();
    expect(cooldownRemainingMs()).toBe(COOLDOWN_MS);
    vi.advanceTimersByTime(45_000);
    expect(cooldownRemainingMs()).toBe(15_000);
    vi.advanceTimersByTime(15_000);
    expect(cooldownRemainingMs()).toBe(0);
  });

  it('ignores garbage and absurd future values', () => {
    localStorage.setItem(COOLDOWN_KEY, 'soon');
    expect(cooldownRemainingMs()).toBe(0);
    localStorage.setItem(COOLDOWN_KEY, String(Date.now() + 10 * 60_000));
    expect(cooldownRemainingMs()).toBe(COOLDOWN_MS);
  });
});

describe('describeFailure', () => {
  it.each([
    ['secret_missing', 'Save the CPA management key: see Settings → cpamc-quota'],
    ['http_401', 'CPA rejected the management key (401): check it in Settings → cpamc-quota'],
    ['http_404', 'not found (404)'],
    ['timeout', 'not reachable'],
    ['network', 'not reachable'],
    ['forbidden_origin', 'outside the allowed origin'],
    ['invalid_request', 'Invalid CPA URL'],
    ['http_503', 'CPA error 503'],
    ['mystery', 'mystery'],
  ])('%s', (code, text) => {
    const failure = describeFailure(code, DEFAULT_BASE);
    expect(failure.code).toBe(code);
    expect(failure.reason).toContain(text);
  });

  it('names the CPA host for connection failures', () => {
    expect(describeFailure('network', DEFAULT_BASE).reason).toContain('127.0.0.1:8317');
  });
});

describe('client.read', () => {
  it('probes /status once at startup, then reads /quotas and /health', async () => {
    const { http, client } = setup();
    const result = await client.read();
    expect(result.ok).toBe(true);
    expect([...http.calls].sort()).toEqual(['health', 'quotas', 'status']);
    http.calls.length = 0;
    await client.read();
    expect([...http.calls].sort()).toEqual(['health', 'quotas']);
  });

  it('sends the secret by name and never a header or body', async () => {
    const { http, client } = setup();
    await client.read();
    expect(http.requests.every((r) => r.secret === 'cpa-management-key')).toBe(true);
    expect(http.requests.every((r) => r.method === undefined || r.method === 'GET')).toBe(true);
    expect(http.requests.every((r) => r.url.startsWith(`${DEFAULT_BASE}/`))).toBe(true);
    expect(http.requests.some((r) => 'headers' in r || 'body' in r)).toBe(false);
  });

  it('writes the shared cache and serves a fresh one without any request', async () => {
    const { http, client } = setup();
    await client.read({ maxAgeMs: 96_000 });
    expect(readCache()?.at).toBe(Date.now());
    http.calls.length = 0;
    vi.advanceTimersByTime(95_000);
    const cached = await client.read({ maxAgeMs: 96_000 });
    expect(http.calls).toEqual([]);
    expect(cached).toMatchObject({ ok: true, fromCache: true });
    vi.advanceTimersByTime(2_000);
    const refreshed = await client.read({ maxAgeMs: 96_000 });
    expect(http.count('quotas')).toBe(1);
    expect(refreshed).toMatchObject({ ok: true, fromCache: false });
  });

  it('never skips for a future-dated cache', async () => {
    const { http, client } = setup();
    writeCache({ at: Date.now() + 60_000, quotas: fixtures.quotas, health: fixtures.health });
    await client.read({ maxAgeMs: 96_000 });
    expect(http.count('quotas')).toBe(1);
  });

  it('reports plugin missing when /status is 404, and probes again next cycle', async () => {
    const { http, client } = setup();
    http.overrides.status = fail('http_404', 404);
    const first = await client.read();
    expect(first).toMatchObject({ ok: false, failure: { code: 'http_404' } });
    expect(http.calls).toEqual(['status']);
    await client.read();
    expect(http.calls).toEqual(['status', 'status']);
    delete http.overrides.status;
    http.calls.length = 0;
    const recovered = await client.read();
    expect(recovered.ok).toBe(true);
    expect([...http.calls].sort()).toEqual(['health', 'quotas', 'status']);
  });

  it('rejects a /status that is not the plugin', async () => {
    const { http, client } = setup();
    http.overrides.status = ok({ hello: 'world' });
    const result = await client.read();
    expect(result).toMatchObject({ ok: false, failure: { code: 'bad_status' } });
  });

  it('probes /status again after a failed /quotas', async () => {
    const { http, client } = setup();
    await client.read();
    http.overrides.quotas = fail('network');
    const down = await client.read();
    expect(down).toMatchObject({ ok: false, failure: { code: 'network' } });
    delete http.overrides.quotas;
    http.calls.length = 0;
    const up = await client.read();
    expect(up.ok).toBe(true);
    expect(http.count('status')).toBe(1);
  });

  it('fails on 401 and secret_missing from /health too', async () => {
    const { http, client } = setup();
    http.overrides.health = fail('http_401', 401);
    expect(await client.read()).toMatchObject({ ok: false, failure: { code: 'http_401' } });
    http.overrides.health = fail('secret_missing');
    expect(await client.read()).toMatchObject({ ok: false, failure: { code: 'secret_missing' } });
  });

  it('keeps the quotas when /health is merely unavailable (health null)', async () => {
    const { http, client } = setup();
    http.overrides.health = fail('http_404', 404);
    const result = await client.read();
    expect(result).toMatchObject({ ok: true, entry: { health: null } });
  });

  it('logs failure codes, never response bodies', async () => {
    const { http, client } = setup();
    http.overrides.quotas = {
      status: 500,
      ok: false,
      data: { secret: 'LEAK-ME', email: 'ana@example.com' },
      error: 'http_500',
    };
    await client.read();
    const logged = JSON.stringify([...log.warn.mock.calls, ...log.error.mock.calls]);
    expect(logged).toContain('http_500');
    expect(logged).not.toContain('LEAK-ME');
    expect(logged).not.toContain('ana@example.com');
  });
});

describe('client.checkNow', () => {
  it('asks /quotas?refresh=true plus /health and starts the shared cooldown', async () => {
    const { http, client } = setup();
    const result = await client.checkNow();
    expect(result).toMatchObject({ ok: true });
    expect([...http.calls].sort()).toEqual(['health', 'quotas?refresh=true']);
    expect(cooldownRemainingMs()).toBe(COOLDOWN_MS);
    expect(readCache()?.at).toBe(Date.now());
  });

  it('refuses while cooling down (also when another window started it)', async () => {
    const { http, client } = setup();
    startCooldown();
    vi.advanceTimersByTime(20_000);
    const result = await client.checkNow();
    expect(result).toMatchObject({ ok: false, cooling: 40_000 });
    expect(http.calls).toEqual([]);
    vi.advanceTimersByTime(40_000);
    expect((await client.checkNow()).ok).toBe(true);
    expect(http.count('quotas')).toBe(1);
  });

  it('is the only caller of refresh=true', async () => {
    const { http, client } = setup();
    await client.read();
    await client.read({ maxAgeMs: 1 });
    expect(http.calls.some((c) => c.includes('refresh'))).toBe(false);
  });
});

describe('health helper for tests', () => {
  it('flips one account', () => {
    const h = healthWith('ag1', 'rate_limited') as { accounts: { state: string }[] };
    expect(h.accounts[0]?.state).toBe('rate_limited');
  });
});
