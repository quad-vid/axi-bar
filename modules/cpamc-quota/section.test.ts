import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { createHttp, fail, fixtures, NOW } from './__tests__/harness';
import { CACHE_KEY } from './data';
import { mountSection, type QuotaSectionContext } from './section';

function harness() {
  const net = createHttp();
  const ctx = {
    http: net.http,
    settings: {
      get: <T = unknown>() => ({ refreshSeconds: 120 }) as T,
      onChange: () => () => undefined,
    },
    icons: { render: renderIcon },
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } satisfies QuotaSectionContext;
  const target = document.createElement('div');
  document.body.append(target);
  return { net, ctx, target };
}
const seedCache = () =>
  localStorage.setItem(
    CACHE_KEY,
    JSON.stringify({ at: Date.now(), quotas: fixtures.quotas, health: fixtures.health }),
  );
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('sidebar section', () => {
  it('renders the health summary and one compact row per account', async () => {
    seedCache();
    const h = harness();
    const stop = mountSection(h.target, h.ctx);
    await tick();
    expect(h.target.querySelector('.qt-pool')?.textContent).toContain('4 healthy');
    const rows = [...h.target.querySelectorAll<HTMLElement>('.qt-srow')];
    expect(rows).toHaveLength(8);
    const row = rows.find((r) => r.dataset.account === 'ag5');
    expect(row?.querySelector('.qt-pill')?.textContent).toBe('Unauthorized');
    expect(row?.querySelector('.qt-prov')).not.toBeNull();
    const healthy = rows.find((r) => r.dataset.account === 'ag1');
    expect(healthy?.querySelector('.v')?.textContent).toMatch(/^.+ \d+ %$/u);
    expect(h.target.textContent).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/iu);
    expect(h.target.textContent).not.toContain('incident');
    stop();
  });

  it('is served by the shared cache: no request at all while it is fresh', async () => {
    seedCache();
    const h = harness();
    const stop = mountSection(h.target, h.ctx);
    await tick();
    expect(h.net.calls).toEqual([]);
    stop();
  });

  it('never requests /incidents, even when it has to fetch', async () => {
    const h = harness();
    const stop = mountSection(h.target, h.ctx);
    await tick();
    await tick(240_000);
    expect(h.net.calls.length).toBeGreaterThan(0);
    expect(h.net.calls.some((c) => c.includes('incidents'))).toBe(false);
    stop();
  });

  it('stops asking once unmounted', async () => {
    const h = harness();
    const stop = mountSection(h.target, h.ctx);
    await tick();
    stop();
    h.net.calls.length = 0;
    await tick(600_000);
    expect(h.net.calls).toEqual([]);
  });

  it('explains the failure instead of breaking', async () => {
    const h = harness();
    h.net.overrides.status = fail('http_404', 404);
    const stop = mountSection(h.target, h.ctx);
    await tick();
    expect(h.target.querySelector('[role="alert"]')?.textContent).toContain(
      'Quota plugin not found',
    );
    stop();
  });

  it('reads shared updates without polling CPA', async () => {
    seedCache();
    const h = harness();
    const stop = mountSection(h.target, h.ctx);
    await tick(240_000);
    expect(h.target.querySelectorAll('.qt-srow')).toHaveLength(8);
    expect(h.net.calls).toEqual([]);
    const newValue = JSON.stringify({ at: Date.now(), quotas: { accounts: [] }, health: null });
    localStorage.setItem(CACHE_KEY, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY, newValue }));
    expect(h.target.querySelectorAll('.qt-srow')).toHaveLength(0);
    stop();
  });
});
