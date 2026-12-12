import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { createScheduler } from '../../core/runtime/scheduler';
import { writable } from '../../core/runtime/store';
import { createHttp, fail, fixtures, NOW } from './__tests__/harness';
import { CACHE_KEY, COOLDOWN_KEY } from './data';
import { mountPanel, type QuotaPanelContext } from './panel';

function harness(payload: unknown = { bar: 'bar-1' }) {
  const net = createHttp();
  const scheduler = createScheduler({ visible: writable(true) });
  const emit = vi.fn<QuotaPanelContext['emit']>();
  const close = vi.fn();
  const ctx = {
    http: net.http,
    schedule: (everyMs, fn) => scheduler.schedule(everyMs, fn),
    settings: {
      get: <T = unknown>() => ({ refreshSeconds: 120 }) as T,
      onChange: () => () => undefined,
    },
    icons: { render: renderIcon },
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    payload,
    emit,
    close,
  } satisfies QuotaPanelContext;
  const target = document.createElement('div');
  document.body.append(target);
  return { net, ctx, target, emit, close, scheduler };
}

const seedCache = (at = Date.now()) =>
  localStorage.setItem(
    CACHE_KEY,
    JSON.stringify({ at, quotas: fixtures.quotas, health: fixtures.health }),
  );
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);
const cards = (t: HTMLElement) => [...t.querySelectorAll<HTMLElement>('.qt-card')];
const checkBtn = (t: HTMLElement) => t.querySelector<HTMLButtonElement>('.qt-foot .qt-btn');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('panel from the shared cache', () => {
  it('renders from a fresh cache without a single request', async () => {
    seedCache();
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    expect(h.net.calls).toEqual([]);
    expect(cards(h.target)).toHaveLength(8);
    stop();
  });

  it('does not poll CPA while open, even when its snapshot ages', async () => {
    seedCache();
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick(240_000);
    expect(cards(h.target)).toHaveLength(8);
    expect(h.net.calls).toEqual([]);
    stop();
  });

  it('picks up a snapshot published by the bar without calling CPA again', () => {
    seedCache();
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    expect(cards(h.target)).toHaveLength(8);
    const newValue = JSON.stringify({
      at: Date.now(),
      quotas: { generated_at: new Date(Date.now()).toISOString(), accounts: [] },
      health: fixtures.health,
    });
    localStorage.setItem(CACHE_KEY, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY, newValue }));
    expect(cards(h.target)).toHaveLength(0);
    expect(h.net.calls).toEqual([]);
    stop();
  });

  it('fetches when the cache is missing or stale', async () => {
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    expect(h.target.textContent).toContain('Loading');
    await tick();
    expect(h.net.count('quotas')).toBe(1);
    expect(cards(h.target)).toHaveLength(8);
    stop();

    localStorage.clear();
    seedCache(Date.now() - 200_000);
    const stale = harness();
    const stop2 = mountPanel(stale.target, stale.ctx);
    expect(cards(stale.target)).toHaveLength(8); // stale data shown immediately
    await tick();
    expect(stale.net.count('quotas')).toBe(1);
    stop2();
  });

  it('shows the failure reason when there is nothing to show', async () => {
    const h = harness();
    h.net.overrides.status = fail('secret_missing');
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    expect(h.target.querySelector('[role="alert"]')?.textContent).toContain(
      'Save the CPA management key: see Settings → cpamc-quota',
    );
    stop();
  });
});

describe('cards (fixtures)', () => {
  async function open() {
    seedCache();
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    return { h, stop };
  }

  it('renders 5 Antigravity + Claude + Codex cards in view-model order', async () => {
    const { h, stop } = await open();
    const order = cards(h.target).map((c) => c.dataset.account);
    expect(order).toHaveLength(8);
    const providers = cards(h.target).map((c) => c.querySelector('.qt-prov')?.textContent);
    expect(providers.filter((p) => p === 'Antigravity')).toHaveLength(5);
    expect(providers.filter((p) => p === 'Claude')).toHaveLength(2);
    expect(providers.filter((p) => p === 'Codex')).toHaveLength(1);
    // Needs-attention accounts come first.
    const first = cards(h.target)[0];
    expect(first?.className).toMatch(/crit|err/u);
    stop();
  });

  it('an Antigravity card has exactly the bars "Gemini" and "Claude · Gpt"', async () => {
    const { h, stop } = await open();
    const ag = cards(h.target).filter(
      (c) => c.querySelector('.qt-prov')?.textContent === 'Antigravity',
    );
    const healthy = ag.find((c) => c.dataset.account === 'ag1');
    const labels = [...(healthy?.querySelectorAll('.qt-bar .w') ?? [])].map((e) => e.textContent);
    expect(labels).toEqual(['Claude · Gpt', 'Gemini']);
    stop();
  });

  it('never shows a full email', async () => {
    const { h, stop } = await open();
    expect(h.target.textContent).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/iu);
    stop();
  });

  it('header shows the plugin cache age and the /health summary', async () => {
    const { h, stop } = await open();
    expect(h.target.querySelector('.qt-age')?.textContent).toMatch(/^cached /u);
    expect(h.target.querySelector('.qt-pool')?.textContent).toContain('4 healthy');
    expect(h.target.querySelector('.qt-pool')?.textContent).toContain('2 rate limited');
    stop();
  });

  it('filters by provider with counts and goes back to All', async () => {
    const { h, stop } = await open();
    const buttons = [...h.target.querySelectorAll<HTMLButtonElement>('.qt-filters button')];
    expect(buttons.map((b) => b.textContent)).toEqual([
      'All 8',
      'Antigravity 5',
      'Claude 2',
      'Codex 1',
    ]);
    buttons[1]?.click();
    expect(cards(h.target)).toHaveLength(5);
    expect(h.target.querySelector('.qt-filters button[aria-pressed="true"]')?.textContent).toBe(
      'Antigravity 5',
    );
    h.target.querySelector<HTMLButtonElement>('.qt-filters button')?.click();
    expect(cards(h.target)).toHaveLength(8);
    stop();
  });

  it('Antigravity cards list unmatched model ids in the tooltip only', async () => {
    const quotas = structuredClone(fixtures.quotas) as {
      accounts: { auth_index: string; models?: unknown[] }[];
    };
    const ag = quotas.accounts.find((a) => a.auth_index === 'ag1');
    ag?.models?.push(
      { model: 'chat_20706', remaining_percent: 0 },
      { model: 'tab_flash_lite_preview', remaining_percent: 0 },
    );
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ at: Date.now(), quotas, health: fixtures.health }),
    );
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    const el = cards(h.target).find((c) => c.dataset.account === 'ag1');
    expect([...(el?.querySelectorAll('.qt-bar .w') ?? [])].map((e) => e.textContent)).toEqual([
      'Claude · Gpt',
      'Gemini',
    ]);
    expect(el?.title).toContain('chat_20706');
    expect(el?.title).toContain('tab_flash_lite_preview');
    expect(el?.textContent).not.toContain('chat_20706');
    stop();
  });

  it('state pills appear for non-OK accounts', async () => {
    const { h, stop } = await open();
    const pills = [...h.target.querySelectorAll('.qt-pill')].map((p) => p.textContent);
    expect(pills.some((p) => p?.startsWith('Rate limited'))).toBe(true);
    expect(pills).toContain('Unauthorized');
    expect(pills).toContain('Degraded');
    stop();
  });
});

describe('Check now', () => {
  it('asks refresh=true once, then disables with the remaining seconds', async () => {
    seedCache();
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    const btn = checkBtn(h.target);
    expect(btn?.disabled).toBe(false);
    expect(btn?.textContent).toContain('Check now');
    btn?.click();
    await tick();
    expect(h.net.calls).toContain('quotas?refresh=true');
    expect(h.net.calls).toContain('health');
    const after = checkBtn(h.target);
    expect(after?.disabled).toBe(true);
    expect(after?.textContent).toMatch(/Check now \(\d+ s\)/u);
    await tick(10_000);
    expect(checkBtn(h.target)?.textContent).toMatch(/\((50|51) s\)/u); // repaints once per second
    after?.click();
    await tick();
    expect(h.net.count('quotas')).toBe(1);
    await tick(52_000); // cooldown over + one repaint
    expect(checkBtn(h.target)?.disabled).toBe(false);
    stop();
  });

  it('a cooldown started in another window disables the button here', async () => {
    seedCache();
    localStorage.setItem(COOLDOWN_KEY, String(Date.now() + 30_000));
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    expect(checkBtn(h.target)?.disabled).toBe(true);
    expect(checkBtn(h.target)?.textContent).toContain('(30 s)');
    stop();
  });

  it('a failing check keeps the last data and explains why', async () => {
    seedCache();
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    h.net.overrides.quotas = fail('network');
    checkBtn(h.target)?.click();
    await tick();
    expect(cards(h.target)).toHaveLength(8);
    expect(h.target.querySelector('[role="alert"]')?.textContent).toContain('not reachable');
    stop();
  });
});

describe('footer and cleanup', () => {
  it('"Open in control center" asks the originating bar and closes the popover', async () => {
    seedCache();
    const h = harness({ bar: 'bar-9' });
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    const btn = [...h.target.querySelectorAll<HTMLButtonElement>('.qt-foot .qt-btn')].find((b) =>
      b.textContent.includes('control center'),
    );
    btn?.click();
    expect(h.emit).toHaveBeenCalledWith('open-sidebar', { bar: 'bar-9' });
    expect(h.close).toHaveBeenCalled();
    stop();
  });

  it('stops its timer on cleanup', async () => {
    seedCache();
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    stop();
    const html = h.target.innerHTML;
    await tick(120_000);
    expect(h.target.innerHTML).toBe(html);
    expect(h.net.calls).toEqual([]);
  });

  it('keeps quota meters in flow and health metadata separate', async () => {
    seedCache();
    const h = harness();
    const stop = mountPanel(h.target, h.ctx);
    await tick();
    const card = cards(h.target).find((candidate) => candidate.querySelector('.qt-quota-body'));
    expect(card?.querySelector('.qt-quota-body')).not.toBeNull();
    expect(card?.querySelector('.qt-bar-details')).not.toBeNull();
    expect(card?.querySelector('.qt-meter')).not.toBeNull();
    expect(cards(h.target).some((candidate) => candidate.querySelector('.qt-meta'))).toBe(true);
    const { CSS } = await import('./styles');
    expect(CSS).not.toMatch(/\.qt-meter\s*\{[^}]*position:\s*absolute/u);
    expect(CSS).not.toMatch(/\.qt-bar\s*\{[^}]*height:/u);
    stop();
  });

  it('plain cards: no one-sided coloured edge in the styles', async () => {
    const { CSS } = await import('./styles');
    expect(CSS).not.toMatch(/box-shadow:\s*inset/u);
    expect(CSS).not.toContain('scrollbar');
  });

  it('uses tokens only: no hard-coded hex colours and no backdrop-filter in the styles', async () => {
    const { CSS } = await import('./styles');
    expect(CSS).not.toMatch(/#[0-9a-f]{3,8}\b/iu);
    expect(CSS).not.toContain('backdrop-filter');
  });
});
