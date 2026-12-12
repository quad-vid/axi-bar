import { render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writable } from '../runtime/store';
import type { HostState, ModuleHost } from './host';
import ModuleHostView from './ModuleHost.svelte';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function fakeHost(initial: HostState = { status: 'loading' }) {
  const state = writable<HostState>(initial);
  const host: ModuleHost & { started: HTMLElement[]; destroyed: number } = {
    started: [],
    destroyed: 0,
    state: { subscribe: (fn) => state.subscribe(fn) },
    start(el) {
      host.started.push(el);
    },
    destroy() {
      host.destroyed += 1;
    },
  };
  return { host, state };
}

describe('ModuleHost.svelte', () => {
  it('starts the host on the mount point and destroys it on unmount', () => {
    const { host } = fakeHost();
    const { container, unmount } = render(ModuleHostView, { host, id: 'sample' });
    expect(host.started).toHaveLength(1);
    expect(container.querySelector('.axi-host')).toBe(host.started[0]);
    expect(host.destroyed).toBe(0);
    unmount();
    expect(host.destroyed).toBe(1);
  });

  it('shows no failure chip while loading or active', async () => {
    const { host, state } = fakeHost();
    const { container } = render(ModuleHostView, { host, id: 'sample' });
    expect(container.querySelector('.axi-state-failed')).toBeNull();
    state.set({ status: 'active' });
    await Promise.resolve();
    expect(container.querySelector('.axi-state-failed')).toBeNull();
  });

  it('failed: 50 % chip with red alert icon and a tooltip', async () => {
    const { host, state } = fakeHost();
    const { container } = render(ModuleHostView, { host, id: 'sample' });
    state.set({ status: 'failed', reason: 'boom', tooltip: 'sample failed · boom · retry in 5 s' });
    await Promise.resolve();
    const chip = container.querySelector('.axi-chip.axi-state-failed');
    expect(chip).not.toBeNull();
    expect(chip?.querySelector('.alert .axi-icon')?.getAttribute('data-icon')).toBe(
      'warning_alert',
    );
    expect(chip?.querySelector('[role="tooltip"]')?.textContent).toBe(
      'sample failed · boom · retry in 5 s',
    );
    expect(chip?.getAttribute('aria-label')).toBe(
      'sample: module failed. sample failed · boom · retry in 5 s',
    );
    expect(chip?.getAttribute('title')).toBe('sample failed · boom · retry in 5 s');
  });

  it('removes the failure chip when the module recovers', async () => {
    const { host, state } = fakeHost({ status: 'failed', tooltip: 't' });
    const { container } = render(ModuleHostView, { host, id: 'sample' });
    expect(container.querySelector('.axi-state-failed')).not.toBeNull();
    state.set({ status: 'active' });
    await Promise.resolve();
    expect(container.querySelector('.axi-state-failed')).toBeNull();
  });
});
