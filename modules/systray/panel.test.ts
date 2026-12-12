import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { writable } from '../../core/runtime/store';
import type { PanelContext } from '../../core/sdk/types';
import { mountPanel } from './panel';

type TestContext = Pick<PanelContext, 'providers' | 'icons' | 'settings' | 'log'>;

const icon = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  iconUrl: `blob:${id}`,
  iconHash: `h-${id}`,
  tooltip: `Tip ${id}`,
  ...extra,
});

function harness(initial: Record<string, unknown> = {}) {
  let settings = initial;
  const listeners = new Set<(value: unknown) => void>();
  const offSettings = vi.fn();
  const systray = writable<unknown>(null);
  const release = vi.fn();
  const handlers = {
    onHoverEnter: vi.fn(() => Promise.resolve()),
    onHoverLeave: vi.fn(() => Promise.resolve()),
    onHoverMove: vi.fn(() => Promise.resolve()),
    onRightClick: vi.fn(() => Promise.resolve()),
    onLeftClick: vi.fn(() => Promise.resolve()),
    onLeftDoubleClick: vi.fn(() => Promise.resolve()),
    onMiddleClick: vi.fn(() => Promise.resolve()),
  };
  const output = (ids: string[]) => ({ icons: ids.map((id) => icon(id)), ...handlers });
  const warn = vi.fn<(...a: unknown[]) => void>();
  const ctx = {
    providers: {
      get(name) {
        if (name !== 'systray') throw new Error(`unexpected ${name}`);
        return {
          subscribe(run) {
            const off = systray.subscribe(run);
            return () => {
              off();
              release();
            };
          },
        };
      },
    },
    icons: { render: renderIcon },
    settings: {
      get: <T = unknown>() => settings as T,
      onChange: (run: (value: unknown) => void) => {
        listeners.add(run);
        return () => {
          offSettings();
          listeners.delete(run);
        };
      },
    },
    log: { info: vi.fn(), warn, error: vi.fn() },
  } satisfies TestContext;
  const target = document.createElement('div');
  document.body.append(target);
  const setSettings = (next: Record<string, unknown>) => {
    settings = next;
    for (const run of listeners) run(next);
  };
  return { ctx, target, systray, release, handlers, output, warn, setSettings, offSettings };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const cells = (target: Element) =>
  Array.from(target.querySelectorAll<HTMLButtonElement>('button.tray-icon'));

describe('systray panel', () => {
  it('shows "No hidden icons" when the overflow is empty', () => {
    const { ctx, target, systray, output } = harness({ maxIcons: 2 });
    mountPanel(target, ctx);
    expect(target.textContent).toContain('No hidden icons');
    systray.set(output(['1', '2']));
    expect(cells(target)).toHaveLength(0);
    expect(target.textContent).toContain('No hidden icons');
  });

  it('lists the icons from index maxIcons onward in a grid (default 6)', () => {
    const { ctx, target, systray, output } = harness();
    mountPanel(target, ctx);
    systray.set(output(['1', '2', '3', '4', '5', '6', '7', '8']));
    expect(cells(target).map((b) => b.dataset.id)).toEqual(['7', '8']);
    expect(target.querySelector('.tray-grid')).not.toBeNull();
    expect(target.textContent).not.toContain('No hidden icons');
  });

  it('follows provider updates and maxIcons changes live', () => {
    const { ctx, target, systray, output, setSettings } = harness({ maxIcons: 1 });
    mountPanel(target, ctx);
    systray.set(output(['1', '2', '3']));
    expect(cells(target).map((b) => b.dataset.id)).toEqual(['2', '3']);
    const two = cells(target)[0];
    systray.set(output(['1', '2', '3', '4']));
    expect(cells(target)[0]).toBe(two);
    expect(cells(target)).toHaveLength(3);
    setSettings({ maxIcons: 3 });
    expect(cells(target).map((b) => b.dataset.id)).toEqual(['4']);
  });

  it('forwards the same mouse and keyboard events with sanitized labels', () => {
    const { ctx, target, systray, handlers } = harness({ maxIcons: 0 });
    mountPanel(target, ctx);
    systray.set({ icons: [icon('x', { tooltip: 'A\u202EB' })], ...handlers });
    const x = cells(target)[0]!;
    expect(x.getAttribute('aria-label')).toBe('AB');
    expect(x.querySelector('img')!.getAttribute('src')).toBe('blob:x');
    x.click();
    x.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    x.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    x.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    x.dispatchEvent(new MouseEvent('mouseenter'));
    x.dispatchEvent(new MouseEvent('mouseleave'));
    x.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    x.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    expect(handlers.onLeftClick).toHaveBeenCalledTimes(2);
    expect(handlers.onRightClick).toHaveBeenCalledTimes(2);
    for (const fn of [
      handlers.onLeftDoubleClick,
      handlers.onMiddleClick,
      handlers.onHoverEnter,
      handlers.onHoverLeave,
      handlers.onHoverMove,
    ]) {
      expect(fn).toHaveBeenCalledWith('x');
    }
  });

  it('warns instead of throwing when a handler fails', async () => {
    const { ctx, target, systray, warn } = harness({ maxIcons: 0 });
    mountPanel(target, ctx);
    systray.set({ icons: [icon('x')], onLeftClick: () => Promise.reject(new Error('no')) });
    expect(() => {
      cells(target)[0]!.click();
      cells(target)[0]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    }).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('keeps focus on the same icon across re-renders', () => {
    const { ctx, target, systray, output } = harness({ maxIcons: 0 });
    mountPanel(target, ctx);
    systray.set(output(['a', 'b']));
    cells(target)[1]!.focus();
    systray.set(output(['a', 'b', 'c']));
    expect(document.activeElement).toBe(cells(target)[1]);
  });

  it('releases subscriptions and listeners on cleanup (idempotent)', () => {
    const { ctx, target, systray, output, handlers, release, offSettings } = harness({
      maxIcons: 0,
    });
    const cleanup = mountPanel(target, ctx);
    systray.set(output(['a']));
    const a = cells(target)[0]!;
    cleanup();
    cleanup();
    expect(release).toHaveBeenCalledTimes(1);
    expect(offSettings).toHaveBeenCalledTimes(1);
    a.click();
    expect(handlers.onLeftClick).not.toHaveBeenCalled();
    systray.set(output(['b']));
    expect(cells(target).map((b) => b.dataset.id)).toEqual(['a']);
  });
});
