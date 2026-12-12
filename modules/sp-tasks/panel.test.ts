import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MIN, NOW, at, fakeCtx, fakeSp } from './__tests__/harness';
import { CACHE_KEY, EMPTY, IGNORED_KEY, writeCache } from './data';
import { TEXT, mountPanel } from './panel';

const flush = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

async function open(prepare?: (sp: ReturnType<typeof fakeSp>) => void) {
  const sp = fakeSp();
  prepare?.(sp);
  const h = fakeCtx(sp.http);
  const target = document.createElement('div');
  document.body.append(target);
  const stop = mountPanel(target, h.ctx);
  await flush(50);
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => target.querySelector<T>(sel);
  const qa = (sel: string) => [...target.querySelectorAll<HTMLElement>(sel)];
  const btn = (act: string, scope: ParentNode = target) =>
    scope.querySelector<HTMLButtonElement>(`button[data-act="${act}"]`)!;
  const task = (id: string) => sp.state.tasks.find((t) => t.id === id)!;
  return { sp, h, target, stop, q, qa, btn, task };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('popover content', () => {
  it('reads SP on open and shows the current task, elapsed, next countdown and the next list', async () => {
    const p = await open();
    const card = p.q('[data-card="current"]')!;
    expect(card.textContent).toContain('Quarterly report');
    expect(card.textContent).toContain('17:30–18:30');
    expect(card.textContent).toContain('Elapsed50 min');
    expect(card.textContent).toContain('10 min left of 60 min');
    expect(card.textContent).toContain('Next in10 min');
    expect(p.qa('[data-list="next"] > button')).toHaveLength(5);
    expect(p.q('[data-list="next"]')!.textContent).toContain('in 10 min');
    expect(p.q('[data-list="unmarked"]')).toBeNull();
    p.stop();
  });

  it('uses a fresh cache without reading SP', async () => {
    writeCache({ ...EMPTY, at: NOW, tried: NOW, statusAt: NOW, tasks: [] });
    const p = await open();
    expect(p.sp.calls).toHaveLength(0);
    expect(p.q('[data-card="next"]')!.textContent).toBe('Nothing with a time today');
    p.stop();
  });

  it('shows the next task when nothing runs, and counts down every second', async () => {
    const p = await open((sp) => {
      sp.state.tasks = sp.state.tasks.filter((t) => t.id !== 'report' && t.id !== 'review');
    });
    const card = p.q('[data-card="next"]')!;
    expect(card.textContent).toContain('No task right now');
    expect(card.textContent).toContain('40 min');
    vi.setSystemTime(new Date(at(18, 56)));
    await flush(1000);
    expect(p.q('[data-card="next"] b')!.textContent).toMatch(/^(4:00|3:5\d)$/u);
    p.stop();
  });

  it('turns critical past the duration', async () => {
    vi.setSystemTime(new Date(at(18, 55)));
    const p = await open();
    expect(p.q('[data-card="current"] .sp-tile b')!.className).toBe('axi-state-critical');
    expect(p.q('[data-card="current"]')!.textContent).toContain('over by 5 min');
    p.stop();
  });

  it('marks tasks without estimate', async () => {
    const p = await open((sp) => {
      sp.state.tasks[0]!.timeEstimate = 0;
    });
    expect(p.q('[data-card="current"]')!.textContent).toContain('30 min (no estimate)');
    p.stop();
  });
});

describe('postpone the current task', () => {
  it('extends it when it fits', async () => {
    vi.setSystemTime(new Date(at(18, 40)));
    const p = await open();
    p.btn('extend-10').click();
    await flush(10);
    expect(p.task('review').timeEstimate).toBe(30 * MIN);
    expect(p.q('[data-card="current"]')!.textContent).toContain('18:30–19:00');
  });

  it('asks on a conflict: what fits, move the next ones or cancel', async () => {
    vi.setSystemTime(new Date(at(18, 40)));
    const p = await open();
    p.btn('extend-15').click();
    await flush(10);
    const box = p.q('.sp-conflict')!;
    expect(box.textContent).toContain('+15 min overlaps «Start the washer» (19:00).');
    expect(p.btn('fits').textContent).toBe('+10 (what fits)');
    p.btn('cancel').click();
    expect(p.q('.sp-conflict')).toBeNull();

    p.btn('extend-15').click();
    await flush(10);
    p.btn('push').click();
    await flush(10);
    expect(p.task('review').timeEstimate).toBe(35 * MIN);
    expect(p.task('washer').dueWithTime).toBe(at(19, 5));
    expect(p.task('cook').dueWithTime).toBe(at(19, 45));
  });

  it('applies only what fits', async () => {
    vi.setSystemTime(new Date(at(18, 40)));
    const p = await open();
    p.btn('extend-15').click();
    await flush(10);
    p.btn('fits').click();
    await flush(10);
    expect(p.task('review').timeEstimate).toBe(30 * MIN);
  });

  it('re-reads SP first when the data is old', async () => {
    const p = await open();
    const before = p.sp.calls.length;
    vi.setSystemTime(new Date(NOW + 60_000));
    p.btn('extend-5').click();
    await flush(10);
    const paths = p.sp.calls
      .slice(before)
      .map((c) => `${c.method ?? 'GET'} ${new URL(c.url).pathname}`);
    expect(paths[0]).toBe('GET /tasks');
  });
});

describe('postpone a following task', () => {
  it('opens a row, delays it and keeps its duration', async () => {
    const p = await open();
    const row = p.q<HTMLButtonElement>('[data-list="next"] button[data-id="washer"]')!;
    row.click();
    expect(row.getAttribute('aria-expanded')).toBe('false'); // re-rendered: query again
    const again = p.q('[data-list="next"] button[data-id="washer"]')!;
    expect(again.getAttribute('aria-expanded')).toBe('true');
    p.btn('delay-15', p.q('[data-for="washer"]')!).click();
    await flush(10);
    expect(p.task('washer').dueWithTime).toBe(at(19, 15));
    expect(p.task('washer').timeEstimate).toBe(10 * MIN);
    expect(p.q('[data-for="washer"]')).toBeNull();
  });

  it('moves the following ones in a chain on a conflict', async () => {
    const p = await open();
    p.q<HTMLButtonElement>('[data-list="next"] button[data-id="cook"]')!.click();
    p.btn('delay-10', p.q('[data-for="cook"]')!).click();
    await flush(10);
    expect(p.q('[data-list="next"] .sp-conflict')!.textContent).toContain('overlaps «Dinner»');
    expect(p.q('[data-act="fits"]')).toBeNull();
    p.btn('push').click();
    await flush(10);
    expect([p.task('cook'), p.task('dinner'), p.task('hang')].map((t) => t.dueWithTime)).toEqual([
      at(19, 55),
      at(20, 25),
      at(20, 55),
    ]);
  });
});

describe('done, unmarked and ignore', () => {
  it('marks the current task done and moves on', async () => {
    const p = await open();
    p.btn('done').click();
    await flush(10);
    expect(p.task('report').isDone).toBe(true);
    expect(p.q('[data-card="next"]')!.textContent).toContain('No task right now');
  });

  it('lists started tasks that were not marked, with Done and Ignore', async () => {
    vi.setSystemTime(new Date(at(19, 5)));
    const p = await open();
    const rows = () => p.qa('[data-list="unmarked"] .sp-li').map((r) => r.dataset.id);
    expect(rows()).toEqual(['report', 'review']);
    p.btn('ignore', p.q('[data-list="unmarked"] [data-id="report"]')!).click();
    expect(rows()).toEqual(['review']);
    expect(JSON.parse(localStorage.getItem(IGNORED_KEY)!)).toEqual({
      day: '2026-11-21',
      ids: ['report'],
    });
    p.btn('done', p.q('[data-list="unmarked"] [data-id="review"]')!).click();
    await flush(10);
    expect(p.task('review').isDone).toBe(true);
    expect(p.q('[data-list="unmarked"]')).toBeNull();
    expect(p.task('report').isDone).toBe(false);
  });
});

describe('failures', () => {
  it('explains when nothing could be read', async () => {
    const p = await open((sp) => {
      sp.state.down = 'secret_missing';
    });
    expect(p.q('.sp-note')!.textContent).toContain("Turn on Super Productivity's local REST API");
    expect(p.q('[data-card]')).toBeNull();
  });

  it('keeps the last data, disables changes and says why when SP is down', async () => {
    const p = await open();
    p.sp.state.down = 'network';
    vi.setSystemTime(new Date(NOW + 2 * MIN));
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        ...JSON.parse(localStorage.getItem(CACHE_KEY)!),
        failure: 'offline',
        failures: 1,
        tried: NOW + 2 * MIN,
      }),
    );
    window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY }));
    expect(p.q('.sp-note')!.textContent).toBe(TEXT.stale('Super Productivity is not running'));
    expect(p.btn('done').disabled).toBe(true);
    expect(p.btn('extend-5').disabled).toBe(true);
  });

  it('reports a write that failed half way', async () => {
    const p = await open();
    p.sp.state.failPatch = 'dinner';
    p.q<HTMLButtonElement>('[data-list="next"] button[data-id="cook"]')!.click();
    p.btn('delay-10', p.q('[data-for="cook"]')!).click();
    await flush(10);
    p.btn('push').click();
    await flush(10);
    expect(p.q('[role="alert"]')!.textContent).toBe(
      'Updated 1 of 3 tasks: Could not read Super Productivity.',
    );
    expect(p.task('cook').dueWithTime).toBe(at(19, 55));
  });

  it('stops ticking after close', async () => {
    const p = await open();
    p.stop();
    expect(p.target.querySelector('.sp-pop')).toBeNull();
    await flush(5000);
  });
});
