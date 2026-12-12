import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { createScheduler } from '../../core/runtime/scheduler';
import { writable } from '../../core/runtime/store';
import { validateManifest, type ModuleContext } from '../../core/sdk';
import { mount, STALL_MS, unmount } from './index';
import { CSS } from './styles';
import manifest from './manifest.json';

type TestContext = Pick<
  ModuleContext,
  'providers' | 'icons' | 'settings' | 'openPanel' | 'log' | 'schedule'
>;

export const icon = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  iconUrl: `blob:${id}`,
  iconHash: `h-${id}`,
  iconBytes: [],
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
  const output = (ids: string[], extra: object = handlers) => ({
    icons: ids.map((id) => icon(id)),
    ...extra,
  });
  const openPanel = vi.fn<ModuleContext['openPanel']>();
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
    openPanel,
    log: { info: vi.fn(), warn, error: vi.fn() },
    // The real core scheduler (it reads the global timers, which the tests fake).
    schedule: (everyMs, fn) => createScheduler({ visible: writable(true) }).schedule(everyMs, fn),
  } satisfies TestContext;
  const el = document.createElement('div');
  document.body.append(el);
  const setSettings = (next: Record<string, unknown>) => {
    settings = next;
    for (const run of listeners) run(next);
  };
  return { ctx, el, systray, release, handlers, output, openPanel, warn, setSettings, offSettings };
}

afterEach(() => {
  vi.useRealTimers();
  unmount();
  document.body.replaceChildren();
});

const buttons = (el: Element) =>
  Array.from(el.querySelectorAll<HTMLButtonElement>('button.tray-icon'));
const chevron = (el: Element) => el.querySelector<HTMLButtonElement>('button.tray-more');

describe('systray manifest', () => {
  it('ships a right UI manifest just left of power-net with the systray provider only', () => {
    const result = validateManifest(manifest);
    expect(result).toMatchObject({
      ok: true,
      manifest: { id: 'systray', name: 'System tray', kind: 'ui', slot: 'right' },
    });
    expect(result.ok && result.manifest.entry).toBe('index.js');
    expect(result.ok && result.manifest.panel).toBe('panel.js');
    expect(result.ok && result.manifest.permissions).toEqual({ providers: ['systray'] });
    expect(manifest.priority).toBeGreaterThan(50); // after system
    expect(manifest.priority).toBeLessThan(90); // before power-net
  });

  it('declares maxIcons (integer, default 6, 0..30)', () => {
    expect(manifest.settings.properties.maxIcons).toEqual({
      type: 'integer',
      default: 6,
      minimum: 0,
      maximum: 30,
      title: 'Icons shown in the bar',
      description: 'The rest open from the arrow.',
    });
  });
});

describe('systray chip', () => {
  it('stays out of the DOM without icons and appears with them', () => {
    const { ctx, el, systray, output } = harness();
    mount(el, ctx);
    expect(el.children).toHaveLength(0);
    systray.set(output([]));
    expect(el.children).toHaveLength(0);
    systray.set(output(['a']));
    expect(el.querySelector('.systray')).not.toBeNull();
    systray.set(output([]));
    expect(el.children).toHaveLength(0);
  });

  it('renders one 16px button per icon with sanitized label and title', () => {
    const { ctx, el, systray, handlers } = harness();
    mount(el, ctx);
    systray.set({
      icons: [icon('a', { tooltip: 'Drop\u202Ebox' }), icon('b', { tooltip: '' })],
      ...handlers,
    });
    const [a, b] = buttons(el);
    expect(a!.type).toBe('button');
    expect(a!.getAttribute('aria-label')).toBe('Dropbox');
    expect(a!.title).toBe('Dropbox');
    expect(b!.getAttribute('aria-label')).toBe('Tray icon');
    const img = a!.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('blob:a');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.width).toBe(16);
    expect(img.height).toBe(16);
  });

  it('shows the first maxIcons icons (default 6) in provider order, with a chevron for the rest', () => {
    const { ctx, el, systray, output, openPanel } = harness();
    mount(el, ctx);
    systray.set(output(['1', '2', '3', '4', '5', '6', '7', '8']));
    expect(buttons(el).map((b) => b.dataset.id)).toEqual(['1', '2', '3', '4', '5', '6']);
    const more = chevron(el)!;
    expect(more.getAttribute('aria-label')).toBe('Show hidden icons');
    expect(more.hasAttribute('aria-expanded')).toBe(true);
    expect(more.querySelector('svg, span, i')).not.toBeNull();
    expect(more.previousElementSibling).toBe(buttons(el)[5]);
    more.click();
    expect(openPanel).toHaveBeenCalledTimes(1);
  });

  it('has no chevron when everything fits, and only the chevron with maxIcons 0', () => {
    const { ctx, el, systray, output, setSettings } = harness({ maxIcons: 3 });
    mount(el, ctx);
    systray.set(output(['1', '2', '3']));
    expect(buttons(el)).toHaveLength(3);
    expect(chevron(el)).toBeNull();
    setSettings({ maxIcons: 0 });
    expect(buttons(el)).toHaveLength(0);
    expect(chevron(el)).not.toBeNull();
    systray.set(output([]));
    expect(el.children).toHaveLength(0);
  });

  it('follows maxIcons changes live', () => {
    const { ctx, el, systray, output, setSettings } = harness({ maxIcons: 2 });
    mount(el, ctx);
    systray.set(output(['1', '2', '3', '4']));
    expect(buttons(el)).toHaveLength(2);
    setSettings({ maxIcons: 4 });
    expect(buttons(el)).toHaveLength(4);
    expect(chevron(el)).toBeNull();
  });

  it('ignores icons without string id and dedupes by id', () => {
    const { ctx, el, systray, handlers } = harness();
    mount(el, ctx);
    systray.set({ icons: [icon('a'), { iconUrl: 'x' }, icon('a'), { id: 3 }], ...handlers });
    expect(buttons(el).map((b) => b.dataset.id)).toEqual(['a']);
  });

  it('keeps the same <img> while iconHash is unchanged and swaps the src when it changes', () => {
    const { ctx, el, systray, handlers } = harness();
    mount(el, ctx);
    systray.set({ icons: [icon('a'), icon('b')], ...handlers });
    const [a, b] = buttons(el);
    const imgA = a!.querySelector('img')!;
    systray.set({
      icons: [icon('b'), icon('a', { iconUrl: 'blob:a2', tooltip: 'New tip' })],
      ...handlers,
    });
    expect(buttons(el)[1]).toBe(a);
    expect(buttons(el)[0]).toBe(b);
    expect(a!.querySelector('img')).toBe(imgA);
    expect(imgA.getAttribute('src')).toBe('blob:a'); // same hash: untouched
    expect(a!.title).toBe('New tip');
    systray.set({
      icons: [icon('b'), icon('a', { iconHash: 'h2', iconUrl: 'blob:a3' })],
      ...handlers,
    });
    expect(a!.querySelector('img')!.getAttribute('src')).toBe('blob:a3');
    systray.set({ icons: [icon('b')], ...handlers });
    expect(buttons(el)).toHaveLength(1);
  });

  it('forwards mouse events to the matching provider handler with the icon id', () => {
    const { ctx, el, systray, output, handlers } = harness();
    mount(el, ctx);
    systray.set(output(['a', 'b']));
    const b = buttons(el)[1]!;
    b.click();
    expect(handlers.onLeftClick).toHaveBeenCalledWith('b');
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    b.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    expect(handlers.onRightClick).toHaveBeenCalledWith('b');
    b.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(handlers.onLeftDoubleClick).toHaveBeenCalledWith('b');
    b.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(handlers.onMiddleClick).toHaveBeenCalledWith('b');
    b.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(handlers.onMiddleClick).toHaveBeenCalledTimes(1);
    expect(handlers.onRightClick).toHaveBeenCalledTimes(1);
    b.dispatchEvent(new MouseEvent('mouseenter'));
    b.dispatchEvent(new MouseEvent('mouseleave'));
    expect(handlers.onHoverEnter).toHaveBeenCalledWith('b');
    expect(handlers.onHoverLeave).toHaveBeenCalledWith('b');
  });

  it('forwards a native double click as Windows does: click, click, dblclick (no delays)', () => {
    const { ctx, el, systray, output, handlers } = harness();
    mount(el, ctx);
    systray.set(output(['a']));
    const a = buttons(el)[0]!;
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    a.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    expect(handlers.onLeftClick).toHaveBeenCalledTimes(2);
    expect(handlers.onLeftDoubleClick).toHaveBeenCalledTimes(1);
  });

  it('throttles mousemove to one call per 100 ms', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { ctx, el, systray, output, handlers } = harness();
    mount(el, ctx);
    systray.set(output(['a']));
    const a = buttons(el)[0]!;
    const move = () => a.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    move();
    vi.advanceTimersByTime(40);
    move();
    vi.advanceTimersByTime(40);
    move();
    expect(handlers.onHoverMove).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30);
    move();
    expect(handlers.onHoverMove).toHaveBeenCalledTimes(2);
    expect(handlers.onHoverMove).toHaveBeenLastCalledWith('a');
  });

  it('maps Enter/Space to left click and ContextMenu / Shift+F10 to right click', () => {
    const { ctx, el, systray, output, handlers } = harness();
    mount(el, ctx);
    systray.set(output(['a']));
    const a = buttons(el)[0]!;
    const key = (init: KeyboardEventInit) => {
      const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      a.dispatchEvent(e);
      return e;
    };
    expect(key({ key: 'Enter' }).defaultPrevented).toBe(true);
    key({ key: ' ' });
    expect(handlers.onLeftClick).toHaveBeenCalledTimes(2);
    key({ key: 'Enter', repeat: true });
    expect(handlers.onLeftClick).toHaveBeenCalledTimes(2);
    expect(key({ key: 'ContextMenu' }).defaultPrevented).toBe(true);
    key({ key: 'F10', shiftKey: true });
    expect(handlers.onRightClick).toHaveBeenCalledTimes(2);
    key({ key: 'F10' });
    key({ key: 'a' });
    expect(handlers.onRightClick).toHaveBeenCalledTimes(2);
    expect(handlers.onLeftClick).toHaveBeenCalledTimes(2);
  });

  it('does not double-fire a left click when the keyboard activation also yields a click', () => {
    const { ctx, el, systray, output, handlers } = harness();
    mount(el, ctx);
    systray.set(output(['a']));
    const a = buttons(el)[0]!;
    const up = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
    a.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true); // keeps the browser from synthesizing a click
    expect(handlers.onLeftClick).not.toHaveBeenCalled();
  });

  it('never throws and warns with the icon id when a handler is missing, throws or rejects', async () => {
    const { ctx, el, systray, warn } = harness();
    mount(el, ctx);
    systray.set({
      icons: [icon('a')],
      onLeftClick: () => Promise.reject(new Error('nope')),
      onRightClick: () => {
        throw new Error('boom');
      },
    });
    const a = buttons(el)[0]!;
    expect(() => {
      a.click();
      a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      a.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    }).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(3);
    for (const call of warn.mock.calls) expect(call.join(' ')).toContain('a');
  });

  it('uses the latest provider output for handlers', () => {
    const { ctx, el, systray, handlers } = harness();
    mount(el, ctx);
    systray.set({ icons: [icon('a')], ...handlers });
    const next = vi.fn(() => Promise.resolve());
    systray.set({ icons: [icon('a')], ...handlers, onLeftClick: next });
    buttons(el)[0]!.click();
    expect(next).toHaveBeenCalledWith('a');
    expect(handlers.onLeftClick).not.toHaveBeenCalled();
  });

  it('releases subscriptions and listeners on unmount, and remounting does not duplicate', () => {
    const { ctx, el, systray, output, handlers, release, offSettings } = harness();
    mount(el, ctx);
    systray.set(output(['a']));
    const a = buttons(el)[0]!;
    unmount();
    expect(release).toHaveBeenCalledTimes(1);
    expect(offSettings).toHaveBeenCalledTimes(1);
    expect(el.children).toHaveLength(0);
    a.click();
    expect(handlers.onLeftClick).not.toHaveBeenCalled();
    systray.set(output(['b']));
    expect(el.children).toHaveLength(0);
    mount(el, ctx);
    mount(el, ctx);
    expect(release).toHaveBeenCalledTimes(2);
    expect(el.querySelectorAll('.systray')).toHaveLength(1);
  });

  it('releases the provider subscription if the settings subscription fails', () => {
    const { ctx, el, release } = harness();
    const broken = {
      ...ctx,
      settings: {
        get: ctx.settings.get,
        onChange: () => {
          throw new Error('x');
        },
      },
    };
    expect(() => mount(el, broken)).toThrow('x');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('injects one stylesheet using tokens only (dim color, hover text, 8px gap)', () => {
    const { ctx, el, systray, output } = harness();
    mount(el, ctx);
    mount(el, ctx);
    systray.set(output(['a']));
    expect(document.querySelectorAll('style#axi-systray-styles')).toHaveLength(1);
    expect(CSS).toContain('var(--axi-text-dim)');
    expect(CSS).toContain('var(--axi-text)');
    expect(CSS).toContain('gap: 8px');
    expect(CSS).not.toContain('backdrop-filter');
  });
});

// The scheduler re-arms after an awaited run, so these tests advance time with the async API.
describe('systray stall hint (Zebar cannot restart its systray provider after a reload)', () => {
  const hint = (el: Element) => el.querySelector<HTMLElement>('.systray-stalled');

  it('shows a restart hint when the provider never emits', async () => {
    vi.useFakeTimers();
    const { ctx, el } = harness();
    mount(el, ctx);
    await vi.advanceTimersByTimeAsync(STALL_MS - 1);
    expect(hint(el)).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    const node = hint(el);
    expect(node).not.toBeNull();
    expect(node?.textContent).toContain('Restart Zebar');
    expect(node?.title).toBe('Restart Zebar to show tray icons');
    expect(node?.getAttribute('role')).toBe('status');
  });

  it('never shows the hint once the provider emitted, even an empty list', async () => {
    vi.useFakeTimers();
    const { ctx, el, systray, output } = harness();
    mount(el, ctx);
    systray.set(output([]));
    await vi.advanceTimersByTimeAsync(STALL_MS * 2);
    expect(hint(el)).toBeNull();
    expect(el.children).toHaveLength(0);
  });

  it('replaces the hint with the icons when a late emission arrives', async () => {
    vi.useFakeTimers();
    const { ctx, el, systray, output } = harness();
    mount(el, ctx);
    await vi.advanceTimersByTimeAsync(STALL_MS);
    expect(hint(el)).not.toBeNull();
    systray.set(output(['a', 'b']));
    expect(hint(el)).toBeNull();
    expect(buttons(el)).toHaveLength(2);
  });

  it('clears the timer on unmount', async () => {
    vi.useFakeTimers();
    const { ctx, el } = harness();
    mount(el, ctx);
    unmount();
    await vi.advanceTimersByTimeAsync(STALL_MS * 2);
    expect(el.children).toHaveLength(0);
  });
});
