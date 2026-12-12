import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModuleContext } from '../../core/sdk/types';
import { validateManifest } from '../../core/sdk/validate';

type Context = Pick<ModuleContext, 'providers' | 'icons' | 'glazewm'>;

// Missing implementation files should fail individual tests during the test-first run.
const entry = import.meta.glob<{
  mount(el: HTMLElement, ctx: Context): void;
  unmount(): void;
}>('./index.ts', { eager: true })['./index.ts'];
const manifest = import.meta.glob('./manifest.json', { eager: true, import: 'default' })[
  './manifest.json'
];

const state = (isPaused: boolean, modes: { name: string; displayName?: string | null }[] = []) => ({
  isPaused,
  bindingModes: modes.map((m) => ({ displayName: null, keybindings: [], ...m })),
});

function mount(initial: unknown) {
  const el = document.createElement('div');
  const listeners = new Set<(value: unknown) => void>();
  const unsubscribe = vi.fn();
  const glazewm = vi.fn<(command: string) => Promise<void>>(() => Promise.resolve());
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
    icons: {
      render: (name: string) => {
        const icon = document.createElement('span');
        icon.dataset.icon = name;
        return icon;
      },
    },
    glazewm,
  };
  expect(entry, 'glazewm-mode UI entry').toBeDefined();
  entry!.mount(el, ctx);
  return {
    el,
    get,
    glazewm,
    unsubscribe,
    chip: () => el.querySelector<HTMLButtonElement>('button.axi-chip.glazewm-mode'),
    emit: (value: unknown) => listeners.forEach((run) => run(value)),
  };
}

describe('glazewm-mode', () => {
  afterEach(() => entry?.unmount());

  it('declares a valid right-slot UI manifest first in the island, using only glazewm', () => {
    const result = validateManifest(manifest);
    expect(result.ok).toBe(true);
    expect(manifest).toMatchObject({
      id: 'glazewm-mode',
      kind: 'ui',
      slot: 'right',
      priority: 5,
      permissions: { providers: ['glazewm'] },
    });
  });

  it('shows nothing in the normal state', () => {
    const { el, get } = mount(state(false));
    expect(get).toHaveBeenCalledExactlyOnceWith('glazewm');
    expect(el.childElementCount).toBe(0);
  });

  it('shows nothing before GlazeWM output arrives', () => {
    const { el } = mount(null);
    expect(el.childElementCount).toBe(0);
  });

  it('shows a red PAUSED chip that resumes GlazeWM on click', () => {
    const { chip, glazewm } = mount(state(true));
    const button = chip();
    expect(button?.textContent).toBe('PAUSED');
    expect(button?.classList.contains('axi-state-critical')).toBe(true);
    expect(button?.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('media_pause');
    expect(button?.getAttribute('aria-label')).toBe('GlazeWM paused. Click to resume');
    button?.click();
    expect(glazewm).toHaveBeenCalledExactlyOnceWith('wm-toggle-pause');
  });

  it('shows the active binding mode in accent and leaves it on click', () => {
    const { chip, glazewm } = mount(state(false, [{ name: 'pass' }]));
    const button = chip();
    expect(button?.textContent).toBe('PASS');
    expect(button?.classList.contains('axi-state-critical')).toBe(false);
    expect(button?.style.color).toBe('var(--axi-accent)');
    expect(button?.getAttribute('aria-label')).toBe('GlazeWM mode pass. Click to leave');
    button?.click();
    expect(glazewm).toHaveBeenCalledExactlyOnceWith('wm-disable-binding-mode --name pass');
  });

  it('prefers displayName and quotes unusual mode names in the command', () => {
    const { chip, glazewm } = mount(state(false, [{ name: "my mode's", displayName: 'Mine' }]));
    expect(chip()?.textContent).toBe('MINE');
    chip()?.click();
    expect(glazewm).toHaveBeenCalledExactlyOnceWith(
      "wm-disable-binding-mode --name 'my mode'\\''s'",
    );
  });

  it('pause wins over binding modes', () => {
    const { chip, glazewm } = mount(state(true, [{ name: 'resize' }]));
    expect(chip()?.textContent).toBe('PAUSED');
    chip()?.click();
    expect(glazewm).toHaveBeenCalledExactlyOnceWith('wm-toggle-pause');
  });

  it('follows state changes and removes the chip when back to normal', () => {
    const { el, chip, emit } = mount(state(false));
    emit(state(false, [{ name: 'resize' }]));
    expect(chip()?.textContent).toBe('RESIZE');
    emit(state(true));
    expect(el.querySelectorAll('button').length).toBe(1);
    expect(chip()?.textContent).toBe('PAUSED');
    emit(state(false));
    expect(el.childElementCount).toBe(0);
  });

  it('swallows a failed GlazeWM command', async () => {
    const { chip, glazewm } = mount(state(true));
    glazewm.mockRejectedValueOnce(new Error('gone'));
    chip()?.click();
    await Promise.resolve();
    expect(glazewm).toHaveBeenCalledOnce();
  });

  it('unmount unsubscribes and removes the chip', () => {
    const { el, unsubscribe } = mount(state(true));
    entry!.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(el.childElementCount).toBe(0);
  });
});
