import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MIN, NOW, at, fakeCtx, fakeSp } from './__tests__/harness';
import { CACHE_KEY, IGNORED_KEY } from './data';
import { mount, unmount } from './index';

const flush = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

function setup(settings: Record<string, unknown> = {}) {
  const sp = fakeSp();
  const h = fakeCtx(sp.http, settings);
  const host = document.createElement('div');
  document.body.append(host);
  mount(host, h.ctx);
  const chip = () => host.querySelector<HTMLButtonElement>('.sp-chip')!;
  const text = () => chip().textContent?.replace(/\s+/gu, ' ').trim() ?? '';
  return { sp, h, host, chip, text };
}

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

describe('sp-tasks chip', () => {
  it('starts as a loading icon, then shows the current task, elapsed and next countdown', async () => {
    const s = setup();
    expect(s.chip().getAttribute('aria-label')).toBe('Tasks: loading');
    await flush(200);
    expect(s.text()).toContain('Quarterly report');
    expect(s.chip().querySelector('.sp-el')?.textContent).toBe('50 min');
    expect(s.chip().querySelector('.sp-nx')?.textContent).toContain('10 min');
    expect(s.chip().className).toContain('sp-normal');
    expect(s.chip().querySelector<HTMLElement>('.axi-meter > span')?.style.width).toBe('83.3%');
    expect(s.sp.calls.map((c) => new URL(c.url).pathname)).toEqual(['/tasks', '/status']);
  });

  it('ticks locally: warning in the last 5 minutes, seconds from secondsFrom', async () => {
    const s = setup();
    await flush(200);
    vi.setSystemTime(new Date(at(18, 26)));
    await flush(1000);
    expect(s.chip().className).toContain('axi-state-warning');
    expect(s.chip().querySelector('.sp-nx')?.textContent).toMatch(/(4:00|3:5\d)$/u);
  });

  it('shows the next task when nothing is running, and an unmarked badge', async () => {
    const s = setup();
    s.sp.state.tasks.find((t) => t.id === 'report')!.isDone = true;
    s.sp.state.tasks.find((t) => t.id === 'review')!.dueWithTime = at(19, 0) - 5 * MIN;
    await flush(200);
    expect(s.chip().className).toContain('axi-state-muted');
    expect(s.text()).toContain('Review backup PR');
    expect(s.text()).toContain('in 35 min');
    expect(s.chip().querySelector('.axi-badge')).toBeNull();
  });

  it('counts unmarked tasks of today, minus the ignored ones', async () => {
    vi.setSystemTime(new Date(at(19, 5)));
    const s = setup();
    await flush(200);
    expect(s.chip().querySelector('.axi-badge')?.textContent).toBe('2');
    localStorage.setItem(IGNORED_KEY, JSON.stringify({ day: '2026-11-21', ids: ['report'] }));
    window.dispatchEvent(new StorageEvent('storage', { key: IGNORED_KEY }));
    expect(s.chip().querySelector('.axi-badge')?.textContent).toBe('1');
  });

  it('honours chipShows and reschedules on a new interval', async () => {
    const s = setup({ chipShows: 'elapsed' });
    await flush(200);
    expect(s.chip().querySelector('.sp-nx')).toBeNull();
    s.h.setSettings({ chipShows: 'next', refreshSeconds: 60 });
    expect(s.chip().querySelector('.sp-el')).toBeNull();
    expect(s.chip().querySelector('.sp-nx')).not.toBeNull();
  });

  it('reads SP once per interval and shares it with other windows', async () => {
    const s = setup();
    await flush(200);
    await flush(30_000);
    expect(s.sp.calls.filter((c) => new URL(c.url).pathname === '/tasks')).toHaveLength(2);
    expect(
      (JSON.parse(localStorage.getItem(CACHE_KEY)!) as { tasks: unknown[] }).tasks,
    ).toHaveLength(6);
  });

  it('explains why when SP is down and nothing was read yet', async () => {
    const sp = fakeSp();
    sp.state.down = 'network';
    const h = fakeCtx(sp.http);
    const host = document.createElement('div');
    mount(host, h.ctx);
    await flush(200);
    const chip = host.querySelector<HTMLButtonElement>('.sp-chip')!;
    expect(chip.className).toContain('axi-state-failed');
    expect(chip.getAttribute('aria-label')).toBe('Tasks: Super Productivity is not running');
  });

  it('keeps the schedule and adds the reason when SP goes down later', async () => {
    const s = setup();
    await flush(200);
    s.sp.state.down = 'network';
    await flush(30_000);
    expect(s.text()).toContain('Quarterly report');
    expect(s.chip().title).toContain('Super Productivity is not running');
  });

  it('opens the panel on click and cleans up on unmount', async () => {
    const s = setup();
    await flush(200);
    s.chip().click();
    expect(s.h.ctx.openPanel).toHaveBeenCalledWith({});
    unmount();
    expect(s.host.querySelector('.sp-chip')).toBeNull();
    const before = s.sp.calls.length;
    await flush(60_000);
    expect(s.sp.calls).toHaveLength(before);
  });
});
