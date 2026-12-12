import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from '../../core/runtime/store';
import { validateManifest, type ModuleContext } from '../../core/sdk';
import { mount, unmount } from './index';
import manifest from './manifest.json';

interface DateOutput {
  new: Date;
  now: number;
  iso: string;
  formatted: string;
}

function dateOutput(day: number, hour: number, minute: number): DateOutput {
  const date = new Date(2026, 10, day, hour, minute);
  return {
    new: date,
    now: date.getTime(),
    iso: date.toISOString(),
    formatted: 'not the English clock format',
  };
}

function harness(initial: DateOutput | null = null) {
  const output = writable(initial);
  const release = vi.fn();
  const get = vi.fn<ModuleContext['providers']['get']>(() => ({
    subscribe(run) {
      const off = output.subscribe(run);
      return () => {
        release();
        off();
      };
    },
  }));
  const ctx = { providers: { get } } satisfies Pick<ModuleContext, 'providers'>;
  return { el: document.createElement('div'), ctx, output, get, release };
}

// The module exports a single mount/unmount lifecycle.
afterEach(unmount);

describe('Aurora clock', () => {
  it('renders the date, decorative separator and 24-hour time in an Aurora chip', () => {
    const { el, ctx, get } = harness(dateOutput(18, 21, 42));
    mount(el, ctx);

    expect(get).toHaveBeenCalledExactlyOnceWith('date');
    const chip = el.querySelector('.axi-chip.clock');
    expect(Array.from(chip?.children ?? [], (child) => child.className)).toEqual([
      'date',
      'dot',
      'time',
    ]);
    expect(chip?.querySelector('.date')?.textContent).toBe('Wed 18 Nov');
    expect(chip?.querySelector('.dot')?.getAttribute('aria-hidden')).toBe('true');
    expect(chip?.querySelector('.time')?.textContent).toBe('21:42');
  });

  it('updates the same chip when the provider emits, including across midnight', () => {
    const { el, ctx, output } = harness();
    mount(el, ctx);
    const chip = el.querySelector('.clock');
    expect(chip?.querySelector('.time')?.textContent).toBe('—');

    output.set(dateOutput(18, 23, 59));
    expect(chip?.querySelector('.date')?.textContent).toBe('Wed 18 Nov');
    expect(chip?.querySelector('.time')?.textContent).toBe('23:59');

    output.set(dateOutput(19, 0, 5));
    expect(el.querySelector('.clock')).toBe(chip);
    expect(chip?.querySelector('.date')?.textContent).toBe('Thu 19 Nov');
    expect(chip?.querySelector('.time')?.textContent).toBe('00:05');
  });

  it('removes its chip and releases its subscription once on unmount', () => {
    const { el, ctx, output, release } = harness(dateOutput(18, 21, 42));
    const sibling = el.appendChild(document.createElement('span'));
    mount(el, ctx);
    const chip = el.querySelector('.clock');

    unmount();
    unmount();
    output.set(dateOutput(18, 21, 43));

    expect(release).toHaveBeenCalledTimes(1);
    expect(Array.from(el.children)).toEqual([sibling]);
    expect(chip?.querySelector('.time')?.textContent).toBe('21:42');
  });

  it('has an SDK-valid center-slot UI manifest with a shipped JS entry and only date access', () => {
    const result = validateManifest(manifest);
    expect(result).toMatchObject({
      ok: true,
      manifest: {
        id: 'clock',
        name: 'Clock',
        apiVersion: 1,
        kind: 'ui',
        slot: 'center',
        entry: 'index.js',
      },
    });
    expect(result.ok && result.manifest.permissions).toEqual({ providers: ['date'] });
  });
});
