import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createZebarFake } from '../runtime/zebar.fake';
import type { ZebarPort } from '../runtime/zebar';
import type { Timers } from '../runtime/timers';
import { attachPanelLifecycle } from './lifecycle';

type LifecyclePort = Pick<ZebarPort, 'closeSelf' | 'onFocusChanged'>;

let panel: HTMLElement;
let outside: HTMLElement;
let detachers: (() => void)[];

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML =
    '<div data-axi-panel><button id="in">in</button></div><div id="out">out</div>';
  panel = document.querySelector<HTMLElement>('#in')!;
  outside = document.querySelector<HTMLElement>('#out')!;
  detachers = [];
});

afterEach(() => {
  detachers.forEach((detach) => {
    detach();
  });
  vi.useRealTimers();
  document.body.innerHTML = '';
});

async function attach(
  port: LifecyclePort,
  options: Partial<Parameters<typeof attachPanelLifecycle>[0]> = {},
): Promise<() => void> {
  const detach = await attachPanelLifecycle({ doc: document, port, ...options });
  detachers.push(detach);
  return detach;
}

function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

function pointerDown(target: Element): void {
  target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
}

describe('attachPanelLifecycle', () => {
  it('closes on Escape', async () => {
    const fake = createZebarFake();
    await attach(fake);
    press('Escape');
    expect(fake.closed).toBe(1);
  });

  it('ignores other keys', async () => {
    const fake = createZebarFake();
    await attach(fake);
    press('Enter');
    press('a');
    expect(fake.closed).toBe(0);
  });

  it('closes on pointerdown outside the panel', async () => {
    const fake = createZebarFake();
    await attach(fake);
    pointerDown(outside);
    expect(fake.closed).toBe(1);
  });

  it('does not close on pointerdown inside [data-axi-panel]', async () => {
    const fake = createZebarFake();
    await attach(fake);
    pointerDown(panel);
    expect(fake.closed).toBe(0);
  });

  it('uses a custom isInside predicate', async () => {
    const fake = createZebarFake();
    const isInside = vi.fn((target: EventTarget | null) => target === outside);
    await attach(fake, { isInside });
    pointerDown(outside);
    expect(fake.closed).toBe(0);
    expect(isInside).toHaveBeenCalledWith(outside);
    pointerDown(panel);
    expect(fake.closed).toBe(1);
  });

  it('closes after idleMs (default 30s) without focus, starting at attach', async () => {
    const fake = createZebarFake();
    await attach(fake);
    vi.advanceTimersByTime(29_999);
    expect(fake.closed).toBe(0);
    vi.advanceTimersByTime(1);
    expect(fake.closed).toBe(1);
  });

  it('honours a custom idleMs', async () => {
    const fake = createZebarFake();
    await attach(fake, { idleMs: 1000 });
    vi.advanceTimersByTime(1000);
    expect(fake.closed).toBe(1);
  });

  it('cancels the idle timer on the first focus', async () => {
    const fake = createZebarFake();
    await attach(fake, { idleMs: 1000 });
    vi.advanceTimersByTime(900);
    fake.emitFocus(true);
    vi.advanceTimersByTime(10_000);
    expect(fake.closed).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('restarts the idle timer from zero when focus is lost', async () => {
    const fake = createZebarFake();
    await attach(fake, { idleMs: 1000 });
    fake.emitFocus(true);
    vi.advanceTimersByTime(5000);
    fake.emitFocus(false);
    vi.advanceTimersByTime(999);
    expect(fake.closed).toBe(0);
    vi.advanceTimersByTime(1);
    expect(fake.closed).toBe(1);
  });

  it('regaining focus before the deadline cancels the pending close', async () => {
    const fake = createZebarFake();
    await attach(fake, { idleMs: 1000 });
    fake.emitFocus(true);
    fake.emitFocus(false);
    vi.advanceTimersByTime(900);
    fake.emitFocus(true);
    vi.advanceTimersByTime(5000);
    expect(fake.closed).toBe(0);
  });

  it('does not stack timers on repeated blur events', async () => {
    const fake = createZebarFake();
    await attach(fake, { idleMs: 1000 });
    fake.emitFocus(false);
    fake.emitFocus(false);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(fake.closed).toBe(1);
  });

  it('schedules through the injected timers', async () => {
    const fake = createZebarFake();
    const scheduled: { fn: () => void; ms: number }[] = [];
    const cleared: unknown[] = [];
    const timers = {
      now: () => 0,
      setTimeout: (fn: () => void, ms: number) => {
        scheduled.push({ fn, ms });
        return scheduled.length;
      },
      clearTimeout: (handle: unknown) => {
        cleared.push(handle);
      },
    } satisfies Timers;
    await attach(fake, { timers, idleMs: 500 });
    expect(scheduled.map((s) => s.ms)).toEqual([500]);
    fake.emitFocus(true);
    expect(cleared).toEqual([1]);
    fake.emitFocus(false);
    scheduled[1]?.fn();
    expect(fake.closed).toBe(1);
  });

  it('calls closeSelf exactly once across all triggers', async () => {
    const fake = createZebarFake();
    await attach(fake, { idleMs: 1000 });
    press('Escape');
    press('Escape');
    pointerDown(outside);
    fake.emitFocus(false);
    vi.advanceTimersByTime(5000);
    expect(fake.closed).toBe(1);
  });

  it('detach removes listeners, unlistens focus and clears the timer', async () => {
    const fake = createZebarFake();
    const unlisten = vi.fn();
    const port = {
      closeSelf: () => fake.closeSelf(),
      onFocusChanged: (cb: (focused: boolean) => void) =>
        fake.onFocusChanged(cb).then((stop) => () => {
          unlisten();
          stop();
        }),
    } satisfies LifecyclePort;
    const detach = await attach(port, { idleMs: 1000 });
    detach();
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    press('Escape');
    pointerDown(outside);
    fake.emitFocus(false);
    vi.advanceTimersByTime(5000);
    expect(fake.closed).toBe(0);
  });

  it('detach is idempotent', async () => {
    const fake = createZebarFake();
    const detach = await attach(fake);
    detach();
    expect(() => {
      detach();
    }).not.toThrow();
  });

  it('detach after a close does not throw or close again', async () => {
    const fake = createZebarFake();
    const detach = await attach(fake);
    press('Escape');
    detach();
    expect(fake.closed).toBe(1);
  });

  it('resolves only after the focus listener is registered', async () => {
    const registered = vi.fn();
    const port = {
      closeSelf: () => Promise.resolve(),
      onFocusChanged: () => {
        registered();
        return Promise.resolve(() => undefined);
      },
    } satisfies LifecyclePort;
    await attach(port);
    expect(registered).toHaveBeenCalledTimes(1);
  });

  it('swallows closeSelf rejections', async () => {
    const closeSelf = vi.fn(() => Promise.reject(new Error('close failed')));
    const fake = createZebarFake();
    await attach({ closeSelf, onFocusChanged: (cb) => fake.onFocusChanged(cb) });
    press('Escape');
    await vi.advanceTimersByTimeAsync(0);
    expect(closeSelf).toHaveBeenCalledTimes(1);
  });
});
