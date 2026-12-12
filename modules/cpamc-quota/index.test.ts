import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { createScheduler } from '../../core/runtime/scheduler';
import { writable } from '../../core/runtime/store';
import type { ModuleContext } from '../../core/sdk';
import { createHttp, fail, fixtures, healthWith, NOW, ok } from './__tests__/harness';
import { CACHE_KEY, DEFAULT_BASE } from './data';
import { mount, unmount } from './index';

type TestContext = Pick<
  ModuleContext,
  'http' | 'settings' | 'schedule' | 'toast' | 'openPanel' | 'openSidebar' | 'on' | 'icons' | 'log'
>;

const toggles = (over: Record<string, boolean> = {}) => ({
  quotaCritical: true,
  rateLimited: true,
  unauthorized: true,
  degraded: false,
  recovery: false,
  ...over,
});

function harness(initial: Record<string, unknown> = {}, shared?: ReturnType<typeof createHttp>) {
  const net = shared ?? createHttp();
  const visible = writable(true);
  const scheduler = createScheduler({ visible });
  let settings: Record<string, unknown> = { refreshSeconds: 120, notify: toggles(), ...initial };
  const listeners = new Set<(v: unknown) => void>();
  const busListeners = new Map<string, (data: unknown) => void>();
  const toast = vi.fn<ModuleContext['toast']>(() => Promise.resolve());
  const openPanel = vi.fn<ModuleContext['openPanel']>();
  const openSidebar = vi.fn<ModuleContext['openSidebar']>();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ctx = {
    http: net.http,
    schedule: (everyMs, fn) => scheduler.schedule(everyMs, fn),
    settings: {
      get: <T = unknown>() => settings as T,
      onChange: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
    toast,
    openPanel,
    openSidebar,
    on: (topic, cb) => {
      busListeners.set(topic, cb);
      return () => busListeners.delete(topic);
    },
    icons: { render: renderIcon },
    log,
  } satisfies TestContext;
  const el = document.createElement('div');
  document.body.append(el);
  return {
    net,
    ctx,
    el,
    visible,
    scheduler,
    toast,
    openPanel,
    openSidebar,
    log,
    busListeners,
    setSettings(next: Record<string, unknown>) {
      settings = { ...settings, ...next };
      for (const cb of [...listeners]) cb(settings);
    },
    chip: () => el.querySelector<HTMLButtonElement>('button.cpamc-quota-chip'),
  };
}

const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  localStorage.clear();
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('chip', () => {
  it('shows only the gauge icon: no percent, no badge, no meter', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    const chip = h.chip();
    expect(chip).not.toBeNull();
    expect(chip?.children).toHaveLength(1);
    expect(chip?.querySelector<HTMLElement>('.axi-icon')?.dataset.icon).toBe('gauge_quota');
    expect(chip?.textContent).not.toMatch(/\d|%/u);
    expect(h.el.querySelector('.axi-badge, .axi-meter')).toBeNull();
  });

  it('takes its state colour from the worst account', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    // ag5 is unauthorized in the fixtures.
    expect(h.chip()?.classList.contains('axi-state-critical')).toBe(true);
    expect(h.chip()?.getAttribute('aria-label')).toMatch(
      /^AI quotas: Antigravity .+@ Unauthorized/u,
    );
    expect(h.chip()?.getAttribute('aria-label')).not.toContain('gmail.com');
    expect(h.chip()?.title).toBe(h.chip()?.getAttribute('aria-label'));
  });

  it.each([['all healthy and plenty left', { ag1: 'healthy' }, 'ok']])('%s', async () => {
    // Build a world with only the healthy accounts.
    const h = harness();
    const quotas = structuredClone(fixtures.quotas) as { accounts: { auth_index: string }[] };
    quotas.accounts = quotas.accounts.filter((a) => a.auth_index === 'ag1');
    h.net.overrides.quotas = ok(quotas);
    mount(h.el, h.ctx);
    await tick();
    expect(h.chip()?.classList.contains('axi-state-critical')).toBe(false);
    expect(h.chip()?.classList.contains('axi-state-warning')).toBe(false);
    expect(h.chip()?.classList.contains('axi-state-failed')).toBe(false);
    expect(h.chip()?.getAttribute('aria-label')).toBe('AI quotas: all 1 account OK');
  });

  it('is a button that opens the popover and stops after unmount', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    const chip = h.chip();
    chip?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(h.openPanel).toHaveBeenCalledTimes(1);
    unmount();
    chip?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(h.openPanel).toHaveBeenCalledTimes(1);
    expect(h.chip()).toBeNull();
  });

  it('opens the sidebar only for the bar window that opened the popover', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    h.chip()?.click();
    const payload = h.openPanel.mock.calls[0]?.[0] as { bar: string };
    expect(typeof payload.bar).toBe('string');
    const listener = h.busListeners.get('open-sidebar');
    listener?.({ bar: 'someone-else' });
    expect(h.openSidebar).not.toHaveBeenCalled();
    listener?.({ bar: payload.bar });
    expect(h.openSidebar).toHaveBeenCalledWith('cpamc-quota');
  });
});

describe('polling', () => {
  it('reads /status once, then only /quotas and /health every refreshSeconds', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    expect([...h.net.calls].sort()).toEqual(['health', 'quotas', 'status']);
    h.net.calls.length = 0;
    await tick(120_000);
    expect([...h.net.calls].sort()).toEqual(['health', 'quotas']);
    await tick(120_000);
    expect(h.net.calls).toHaveLength(4);
    expect(h.net.calls.some((c) => c.includes('incidents'))).toBe(false);
    expect(h.net.calls.some((c) => c.includes('refresh=true'))).toBe(false);
  });

  it('does not fetch before the interval nor while the bar is hidden', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    h.net.calls.length = 0;
    await tick(100_000);
    expect(h.net.calls).toEqual([]);
    h.visible.set(false);
    await tick(600_000);
    expect(h.net.calls).toEqual([]);
    h.visible.set(true);
    await tick(1_000);
    expect(h.net.count('quotas')).toBe(1);
  });

  it('follows a changed refreshSeconds', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    h.net.calls.length = 0;
    h.setSettings({ refreshSeconds: 300 });
    await tick(1);
    h.net.calls.length = 0;
    await tick(299_000);
    expect(h.net.calls).toEqual([]);
    await tick(2_000);
    expect(h.net.count('quotas')).toBe(1);
  });

  it('two bar windows do not double the requests (shared localStorage cache)', async () => {
    const net = createHttp();
    const a = harness({}, net);
    mount(a.el, a.ctx);
    await tick();
    expect(net.count('quotas')).toBe(1);
    expect(JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}')).toMatchObject({ at: NOW });

    // The second window opens 5 s later and renders from the cache without a request.
    await tick(4_000);
    // Each Zebar window has its own module instance: load a fresh one for window b.
    vi.resetModules();
    const other = await import('./index');
    const b = harness({}, net);
    other.mount(b.el, b.ctx);
    await tick();
    expect(net.count('quotas')).toBe(1);
    expect(b.chip()?.classList.contains('axi-state-critical')).toBe(true);

    // Both tick again about 120 s after: only one fetches.
    await tick(120_000);
    expect(net.count('quotas')).toBe(2);
    expect(net.count('health')).toBe(2);
    expect(net.count('status')).toBe(1);
    other.unmount();
    a.scheduler.dispose();
    b.scheduler.dispose();
  });

  it('re-renders from the cache when another window stores a newer result', async () => {
    const h = harness();
    h.net.overrides.quotas = ok({ accounts: [] });
    mount(h.el, h.ctx);
    await tick();
    expect(h.chip()?.getAttribute('aria-label')).toBe('AI quotas: no accounts');
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ at: Date.now(), quotas: fixtures.quotas, health: fixtures.health }),
    );
    window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY }));
    expect(h.chip()?.getAttribute('aria-label')).toContain('8 accounts');
  });

  it('stops everything on unmount', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    h.net.calls.length = 0;
    unmount();
    await tick(600_000);
    expect(h.net.calls).toEqual([]);
  });
});

describe('failures never break the bar and recover on their own', () => {
  const reasonOf = (h: ReturnType<typeof harness>) => h.chip()?.getAttribute('aria-label') ?? '';

  it('CPA down → failed chip with the reason → recovered next cycle', async () => {
    const h = harness();
    h.net.overrides.status = fail('network');
    mount(h.el, h.ctx);
    await tick();
    expect(h.chip()?.classList.contains('axi-state-failed')).toBe(true);
    expect(reasonOf(h)).toContain('not reachable');
    expect(reasonOf(h)).toContain('127.0.0.1:8317');
    expect(h.chip()?.title).toBe(reasonOf(h));
    expect(h.chip()?.querySelector<HTMLElement>('.axi-icon')?.dataset.icon).toBe('warning_alert');
    expect(h.chip()?.children).toHaveLength(1);

    delete h.net.overrides.status;
    await tick(120_000);
    expect(h.chip()?.classList.contains('axi-state-failed')).toBe(false);
    expect(h.chip()?.getAttribute('aria-label')).toContain('AI quotas');
    expect(h.chip()?.classList.contains('axi-state-critical')).toBe(true);
  });

  it('plugin missing (/status 404)', async () => {
    const h = harness();
    h.net.overrides.status = fail('http_404', 404);
    mount(h.el, h.ctx);
    await tick();
    expect(reasonOf(h)).toContain('Quota plugin not found');
  });

  it('secret_missing tells the user where to save the key', async () => {
    const h = harness();
    h.net.overrides.status = fail('secret_missing');
    mount(h.el, h.ctx);
    await tick();
    expect(reasonOf(h)).toContain('Save the CPA management key: see Settings → cpamc-quota');
  });

  it('401 on /quotas', async () => {
    const h = harness();
    h.net.overrides.quotas = fail('http_401', 401);
    mount(h.el, h.ctx);
    await tick();
    expect(reasonOf(h)).toContain('(401)');
    expect(h.chip()?.classList.contains('axi-state-failed')).toBe(true);
  });

  it('a clicked failed chip still opens the popover (it explains the reason)', async () => {
    const h = harness();
    h.net.overrides.status = fail('network');
    mount(h.el, h.ctx);
    await tick();
    h.chip()?.click();
    expect(h.openPanel).toHaveBeenCalledTimes(1);
  });

  it('logs the failure code but never the response body', async () => {
    const h = harness();
    h.net.overrides.quotas = {
      status: 500,
      ok: false,
      data: { token: 'SECRET-BODY', email: 'ana@example.com' },
      error: 'http_500',
    };
    mount(h.el, h.ctx);
    await tick();
    const logged = JSON.stringify([
      ...h.log.info.mock.calls,
      ...h.log.warn.mock.calls,
      ...h.log.error.mock.calls,
    ]);
    expect(logged).toContain('http_500');
    expect(logged).not.toContain('SECRET-BODY');
    expect(logged).not.toContain('gmail.com');
  });

  it('keeps the base URL on the declared origin', () => {
    expect(new URL(DEFAULT_BASE).origin).toBe('http://127.0.0.1:8317');
  });
});

describe('notifications', () => {
  async function secondCycle(h: ReturnType<typeof harness>, health: unknown) {
    mount(h.el, h.ctx);
    await tick();
    h.net.overrides.health = ok(health);
    await tick(120_000);
  }

  it('the first cycle never notifies, even with problem accounts', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('a new rate_limited account sends one toast with title, body and tag', async () => {
    const h = harness();
    await secondCycle(h, healthWith('ag1', 'rate_limited'));
    expect(h.toast).toHaveBeenCalledTimes(1);
    expect(h.toast).toHaveBeenCalledWith({
      title: 'Account rate limited',
      body: expect.stringMatching(/^Antigravity ana@ rate limited/u) as string,
      tag: 'cpamc-quota:ag1:rateLimited',
    });
  });

  it('repeating the cycle does not repeat the toast', async () => {
    const h = harness();
    await secondCycle(h, healthWith('ag1', 'rate_limited'));
    await tick(120_000);
    await tick(120_000);
    expect(h.toast).toHaveBeenCalledTimes(1);
  });

  it('notify.rateLimited off suppresses it; the other toggles still work', async () => {
    const h = harness({ notify: toggles({ rateLimited: false }) });
    await secondCycle(h, healthWith('ag1', 'rate_limited'));
    expect(h.toast).not.toHaveBeenCalled();
    h.net.overrides.health = ok(healthWith('ag2', 'unauthorized'));
    await tick(120_000);
    expect(h.toast).toHaveBeenCalledTimes(1);
    expect(h.toast.mock.calls[0]?.[0].tag).toBe('cpamc-quota:ag2:unauthorized');
  });

  it('degraded and recovery are off by default and send when turned on', async () => {
    const off = harness();
    await secondCycle(off, healthWith('ag1', 'degraded'));
    expect(off.toast).not.toHaveBeenCalled();
    unmount();

    localStorage.clear();
    const on = harness({ notify: toggles({ degraded: true }) });
    await secondCycle(on, healthWith('ag1', 'degraded'));
    expect(on.toast).toHaveBeenCalledTimes(1);
    expect(on.toast.mock.calls[0]?.[0].title).toBe('Account degraded');
  });

  it('a window reading a cache written by another also diffs, once', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        at: Date.now(),
        quotas: fixtures.quotas,
        health: healthWith('ag1', 'rate_limited'),
      }),
    );
    window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY }));
    window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY }));
    expect(h.toast).toHaveBeenCalledTimes(1);
  });

  it('a failed cycle does not notify nor reset the baseline', async () => {
    const h = harness();
    mount(h.el, h.ctx);
    await tick();
    h.net.overrides.quotas = fail('network');
    await tick(120_000);
    expect(h.toast).not.toHaveBeenCalled();
    delete h.net.overrides.quotas;
    h.net.overrides.health = ok(healthWith('ag1', 'rate_limited'));
    await tick(120_000);
    expect(h.toast).toHaveBeenCalledTimes(1);
  });
});
