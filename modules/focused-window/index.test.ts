import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModuleContext } from '../../core/sdk/types';
import { validateManifest } from '../../core/sdk/validate';
import { DEFAULT_PRIORITY } from '../../core/slots/layout';

type Context = Pick<ModuleContext, 'providers' | 'icons'>;

// Missing implementation files should fail individual tests during the test-first run.
const entry = import.meta.glob<{
  mount(el: HTMLElement, ctx: Context): void;
  unmount(): void;
}>('./index.ts', { eager: true })['./index.ts'];
const manifest = import.meta.glob('./manifest.json', { eager: true, import: 'default' })[
  './manifest.json'
];

const windowFocus = (title: string, processName: string) => ({
  focusedContainer: { type: 'window', title, processName },
});

function mount(initial: unknown) {
  const el = document.createElement('div');
  const listeners = new Set<(value: unknown) => void>();
  const unsubscribe = vi.fn();
  const get = vi.fn(() => ({
    subscribe(run: (value: unknown) => void) {
      listeners.add(run);
      run(initial);
      return () => {
        listeners.delete(run);
        unsubscribe();
      };
    },
  }));
  const ctx: Context = {
    providers: { get },
    icons: { render: () => document.createElement('span') },
  };
  expect(entry, 'focused-window UI entry').toBeDefined();
  entry!.mount(el, ctx);
  return {
    el,
    get,
    unsubscribe,
    emit: (value: unknown) => listeners.forEach((run) => run(value)),
  };
}

describe('focused-window', () => {
  afterEach(() => entry?.unmount());

  it('renders the focused process and title as text in the Aurora chip', () => {
    const title = '<em>Notes</em>';
    const processName = '<b>Editor</b>';
    const { el, get } = mount(windowFocus(title, processName));
    expect(get).toHaveBeenCalledExactlyOnceWith('glazewm');
    const chip = el.querySelector('.axi-chip.window-title');
    expect(chip?.querySelector('.process')?.textContent).toBe(processName);
    expect(chip?.textContent).toContain(title);
    expect(chip?.querySelector('em, b')).toBeNull();
  });

  it('updates the title and process when focus changes', () => {
    const { el, emit } = mount(windowFocus('Notes', 'Editor'));
    emit(windowFocus('Inbox', 'Mail'));
    expect(el.querySelector('.process')?.textContent).toBe('Mail');
    expect(el.textContent).toContain('Inbox');
    expect(el.textContent).not.toContain('Notes');
  });

  it('hides when focus is missing or is not a window, then shows the next window', () => {
    const { el, emit } = mount(null);
    const visibleChip = '.window-title:not([hidden])';
    expect(el.querySelector(visibleChip)).toBeNull();
    emit(windowFocus('Notes', 'Editor'));
    expect(el.querySelector(visibleChip)?.textContent).toContain('Notes');
    emit({ focusedContainer: { type: 'workspace', title: 'Not a window', processName: 'Fake' } });
    expect(el.querySelector(visibleChip)).toBeNull();
    emit(windowFocus('Inbox', 'Mail'));
    expect(el.querySelector(visibleChip)?.textContent).toContain('Inbox');
    emit({});
    expect(el.querySelector(visibleChip)).toBeNull();
  });

  it('unsubscribes and removes its DOM on unmount', () => {
    const { el, emit, unsubscribe } = mount(windowFocus('Notes', 'Editor'));
    entry!.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(el.childElementCount).toBe(0);
    emit(windowFocus('Inbox', 'Mail'));
    expect(el.childElementCount).toBe(0);
  });

  it('declares a valid left-slot UI manifest with only GlazeWM access', () => {
    expect(manifest, 'focused-window manifest').toBeDefined();
    expect(validateManifest(manifest).ok).toBe(true);
    expect(manifest).toMatchObject({
      id: 'focused-window',
      apiVersion: 1,
      kind: 'ui',
      slot: 'left',
      entry: 'index.js',
    });
    expect(manifest).toHaveProperty('permissions', { providers: ['glazewm'] });
    expect(manifest).toHaveProperty('priority', expect.any(Number));
    expect((manifest as { priority: number }).priority).toBeGreaterThan(DEFAULT_PRIORITY);
  });
});
