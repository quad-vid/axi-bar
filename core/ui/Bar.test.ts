import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { RegistryEntry } from '../registry/registry';
import { writable } from '../runtime/store';
import { minimal } from '../sdk/manifest.fixtures';
import type { HostState, ModuleHost } from '../slots/host';
import type { BarModel, PlacedEntry } from '../slots/layout';
import { initialView, type ItemView } from '../slots/output';
import Bar from './Bar.svelte';
import type { BarRuntime } from './runtime';

const empty: BarModel = { left: [], center: [], right: [] };

function placed(id: string, kind: 'script' | 'ui', collapsible = false): PlacedEntry {
  const entry: RegistryEntry = {
    id,
    status: 'resolved',
    baseUrl: `../modules/${id}/`,
    manifest: minimal(kind, id),
  };
  return { entry, kind, collapsible };
}

function itemRuntime(view: Partial<ItemView> = {}): BarRuntime {
  return { view: writable<ItemView>({ ...initialView(), text: 'x', state: 'normal', ...view }) };
}

function hostRuntime(): BarRuntime & { started: number } {
  const state = writable<HostState>({ status: 'active' });
  const host: ModuleHost = {
    state: { subscribe: (fn) => state.subscribe(fn) },
    start: () => undefined,
    destroy: () => undefined,
  };
  return { host, started: 0 };
}

describe('Bar', () => {
  it('renders the ΛXI logo chip with an empty model', () => {
    render(Bar, { model: empty });
    expect(screen.getByRole('button', { name: 'ΛXI, axi menu' }).textContent).toContain('ΛXI');
  });

  it('renders the three Aurora islands in order, even when empty', () => {
    const { container } = render(Bar, { model: empty });
    const islands = [...container.querySelectorAll('.axi-island')];
    expect(islands.map((el) => el.getAttribute('data-island'))).toEqual([
      'left',
      'center',
      'right',
    ]);
  });

  it('keeps the logo as the first chip of the left island', () => {
    const { container } = render(Bar, {
      model: { ...empty, left: [placed('hello', 'script')] },
      runtimes: { hello: itemRuntime({ text: 'hola' }) },
    });
    const left = container.querySelector('[data-island="left"]')!;
    expect(left.firstElementChild?.classList.contains('logo')).toBe(true);
    expect(left.textContent).toContain('hola');
  });

  it('places script items into their island and renders their view', () => {
    const { container } = render(Bar, {
      model: {
        left: [],
        center: [placed('a', 'script')],
        right: [placed('b', 'script'), placed('c', 'script')],
      },
      runtimes: {
        a: itemRuntime({ text: 'A' }),
        b: itemRuntime({ text: 'B', state: 'warning' }),
        c: itemRuntime({ text: 'C' }),
      },
    });
    expect(container.querySelector('[data-island="center"]')?.textContent).toContain('A');
    const right = container.querySelector('[data-island="right"]')!;
    expect(
      [...right.querySelectorAll('.axi-chip:not(.sb-toggle)')].map((c) => c.textContent?.trim()),
    ).toEqual(['B', 'C']);
    expect(right.querySelector('.axi-state-warning')).not.toBeNull();
  });

  it('mounts a host for ui modules', () => {
    const { container } = render(Bar, {
      model: { ...empty, right: [placed('power-net', 'ui')] },
      runtimes: { 'power-net': hostRuntime() },
    });
    expect(container.querySelector('[data-island="right"] .axi-host')).not.toBeNull();
  });

  it('skips entries that have no runtime (e.g. the module failed to start)', () => {
    const { container } = render(Bar, {
      model: { ...empty, right: [placed('ghost', 'script')] },
      runtimes: {},
    });
    expect(container.querySelectorAll('[data-island="right"] [data-module-id]')).toHaveLength(0);
  });

  it('flags collapsible items for the layout', () => {
    const { container } = render(Bar, {
      model: { ...empty, right: [placed('c', 'script', true), placed('n', 'script')] },
      runtimes: { c: itemRuntime(), n: itemRuntime() },
    });
    const flagged = container.querySelectorAll('[data-collapsible="true"]');
    expect(flagged).toHaveLength(1);
  });

  it('has an accessible banner label', () => {
    render(Bar, { model: empty });
    expect(screen.getByLabelText('axi-bar')).toBeTruthy();
  });

  describe('sidebar toggle button', () => {
    const toggleButton = (): HTMLElement =>
      screen.getByRole('button', { name: 'Toggle control center' });

    it('is a 26 px chip button with the artboard title, last in the right island', () => {
      const { container } = render(Bar, {
        model: { ...empty, right: [placed('b', 'script'), placed('c', 'script')] },
        runtimes: { b: itemRuntime(), c: itemRuntime() },
      });
      const button = toggleButton();
      expect(button.tagName).toBe('BUTTON');
      expect(button.getAttribute('type')).toBe('button');
      expect(button.matches('.chip.sb-toggle')).toBe(true);
      expect(button.getAttribute('title')).toBe('Control center');
      const right = container.querySelector('[data-island="right"]')!;
      expect(right.lastElementChild).toBe(button);
      expect(container.querySelectorAll('.sb-toggle')).toHaveLength(1);
    });

    it('shows up in an empty right island too', () => {
      const { container } = render(Bar, { model: empty });
      expect(container.querySelector('[data-island="right"] > .sb-toggle')).not.toBeNull();
    });

    it('draws the sidebar_toggle core icon, hidden from assistive tech', () => {
      render(Bar, { model: empty });
      const icon = toggleButton().querySelector('.axi-icon');
      expect(icon?.getAttribute('data-icon')).toBe('sidebar_toggle');
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
    });

    it('aria-pressed is false by default and follows sidebarOpen', async () => {
      const { rerender } = render(Bar, { model: empty });
      expect(toggleButton().getAttribute('aria-pressed')).toBe('false');
      await rerender({ model: empty, sidebarOpen: true });
      expect(toggleButton().getAttribute('aria-pressed')).toBe('true');
      await rerender({ model: empty, sidebarOpen: false });
      expect(toggleButton().getAttribute('aria-pressed')).toBe('false');
    });

    it('calls onToggleSidebar once per click', async () => {
      const onToggleSidebar = vi.fn<() => void>();
      render(Bar, { model: empty, onToggleSidebar });
      await fireEvent.click(toggleButton());
      expect(onToggleSidebar).toHaveBeenCalledTimes(1);
    });

    it('a click without a handler does not throw', async () => {
      render(Bar, { model: empty });
      await expect(fireEvent.click(toggleButton())).resolves.toBeTruthy();
    });

    it('does not replace the logo as the first chip of the left island', () => {
      const { container } = render(Bar, { model: empty });
      const left = container.querySelector('[data-island="left"]')!;
      expect(left.querySelector('.sb-toggle')).toBeNull();
      expect(left.firstElementChild?.classList.contains('logo')).toBe(true);
    });
  });

  describe('settings entry point (M3-5a)', () => {
    const logo = (): HTMLElement => screen.getByRole('button', { name: 'ΛXI, axi menu' });

    it('calls onOpenSettings once per click on the logo button', async () => {
      const onOpenSettings = vi.fn<() => void>();
      render(Bar, { model: empty, onOpenSettings });
      await fireEvent.click(logo());
      expect(onOpenSettings).toHaveBeenCalledTimes(1);
    });

    it('does not call onToggleSidebar for a logo click', async () => {
      const onOpenSettings = vi.fn<() => void>();
      const onToggleSidebar = vi.fn<() => void>();
      render(Bar, { model: empty, onOpenSettings, onToggleSidebar });
      await fireEvent.click(logo());
      expect(onToggleSidebar).not.toHaveBeenCalled();
    });

    it('a click without a handler does not throw', async () => {
      render(Bar, { model: empty });
      await expect(fireEvent.click(logo())).resolves.toBeTruthy();
    });
  });
});
