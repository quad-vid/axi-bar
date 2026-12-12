import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { writable } from '../../core/runtime/store';
import { validateManifest, type ModuleContext } from '../../core/sdk';
import { mount, unmount } from './index';
import { SPARK_MAX_SAMPLES, SPARK_WINDOW_MS } from './model';
import manifest from './manifest.json';

type TestContext = Pick<ModuleContext, 'providers' | 'icons' | 'settings' | 'openPanel'>;

function harness(settings: Record<string, unknown> = {}) {
  const battery = writable<unknown>(null);
  const network = writable<unknown>(null);
  const releaseBattery = vi.fn();
  const releaseNetwork = vi.fn();
  const get = vi.fn<ModuleContext['providers']['get']>((name) => {
    if (name !== 'battery' && name !== 'network') throw new Error(`Unexpected provider: ${name}`);
    const [store, release] =
      name === 'battery' ? [battery, releaseBattery] : [network, releaseNetwork];
    return {
      subscribe(run) {
        const off = store.subscribe(run);
        return () => {
          off();
          release();
        };
      },
    };
  });
  const render = vi.fn(renderIcon);
  const openPanel = vi.fn<ModuleContext['openPanel']>();
  const ctx = {
    providers: { get },
    icons: { render },
    settings: { get: <T = unknown>() => settings as T, onChange: () => () => undefined },
    openPanel,
  } satisfies TestContext;
  const el = document.createElement('div');
  const icons = () => Array.from(el.querySelectorAll<HTMLElement>('[data-icon]'));
  const glyphs = () => icons().map((icon) => icon.dataset.icon);
  return {
    openPanel,
    el,
    ctx,
    battery,
    network,
    get,
    render,
    icons,
    glyphs,
    releaseBattery,
    releaseNetwork,
  };
}

afterEach(() => unmount());

describe('Aurora power and network', () => {
  it('ships a right-slot UI manifest with only battery and network permissions', () => {
    const result = validateManifest(manifest);
    expect(result).toMatchObject({
      ok: true,
      manifest: { id: 'power-net', apiVersion: 1, kind: 'ui', slot: 'right', entry: 'index.js' },
    });
    expect(result.ok && result.manifest.permissions).toEqual({
      shell: ['explorer'],
      providers: ['battery', 'network'],
    });
    expect(manifest).not.toHaveProperty('actions');
    expect(manifest.panel).toBe('panel.js');
    expect(manifest.sidebarSection).toEqual({
      entry: 'section.js',
      title: 'Power and network',
      order: 10,
    });
    expect(Object.keys(manifest.execs).sort()).toEqual([
      'network-settings',
      'power-options',
      'wifi-settings',
    ]);
    expect(manifest.permissions.shell).toEqual(['explorer']);
  });

  it('shows the SSID and battery percent, honouring showSsid and showPercent', () => {
    const on = harness();
    mount(on.el, on.ctx);
    on.network.set({
      defaultInterface: { type: 'wifi' },
      defaultGateway: { ssid: 'MiCasa-5G', signalStrength: 72 },
    });
    on.battery.set({ chargePercent: 63.6, isCharging: false });
    expect(on.el.querySelector('.ssid')?.textContent).toBe('MiCasa-5G');
    expect(on.el.querySelector('.value')?.textContent).toBe('64%');
    // Order: wifi icon, SSID, battery icon, percent.
    expect(
      Array.from(on.el.querySelector('.power-net')?.children ?? []).map((c) => c.className),
    ).toEqual(['power-net-network', 'ssid', 'power-net-battery', 'value']);

    const off = harness({ showSsid: false, showPercent: false });
    mount(off.el, off.ctx);
    off.network.set({ defaultInterface: { type: 'wifi' }, defaultGateway: { ssid: 'X' } });
    off.battery.set({ chargePercent: 64 });
    expect(off.el.querySelector('.ssid')).toBeNull();
    expect(off.el.querySelector('.value')).toBeNull();
    expect(off.glyphs()).toHaveLength(2);
    unmount();
  });

  it('has no SSID text for Ethernet, disconnected or a missing name', () => {
    const { el, ctx, network } = harness();
    mount(el, ctx);
    network.set({ defaultInterface: { type: 'wifi' }, defaultGateway: { ssid: null } });
    expect(el.querySelector('.ssid')).toBeNull();
    network.set({ defaultInterface: { type: 'ethernet' } });
    expect(el.querySelector('.ssid')).toBeNull();
  });

  it('is a labelled button that opens the panel on click, and stops after unmount', () => {
    const { el, ctx, network, openPanel } = harness();
    mount(el, ctx);
    network.set({ defaultInterface: { type: 'ethernet' } });
    const chip = el.querySelector('button.power-net');
    expect(chip?.getAttribute('aria-label')).toBe('Power and network: Ethernet');
    chip?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(openPanel).toHaveBeenCalledTimes(1);
    unmount();
    chip?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(openPanel).toHaveBeenCalledTimes(1);
  });

  it('builds a dynamic chip label from the network and battery', () => {
    const { el, ctx, network, battery } = harness();
    mount(el, ctx);
    const label = () => el.querySelector('button.power-net')?.getAttribute('aria-label');
    network.set({
      defaultInterface: { type: 'wifi' },
      defaultGateway: { ssid: 'Wi-Fi Carmín', signalStrength: 72 },
    });
    expect(label()).toBe('Power and network: Wi-Fi Wi-Fi Carmín, 72% signal');
    battery.set({ chargePercent: 63.6, isCharging: true });
    expect(label()).toBe(
      'Power and network: Wi-Fi Wi-Fi Carmín, 72% signal; battery 64%, charging',
    );
    network.set({ defaultInterface: null });
    expect(label()).toBe('Power and network: network disconnected; battery 64%, charging');
    network.set(null);
    battery.set(null);
    expect(el.querySelector('button.power-net')).toBeNull();
    network.set({ defaultInterface: { type: 'ethernet' } });
    expect(label()).toBe('Power and network: Ethernet');
  });

  it('leaves the SSID out of the chip label when showSsid is off', () => {
    const { el, ctx, network } = harness({ showSsid: false });
    mount(el, ctx);
    network.set({
      defaultInterface: { type: 'wifi' },
      defaultGateway: { ssid: 'Carmín', signalStrength: 72 },
    });
    expect(el.querySelector('button.power-net')?.getAttribute('aria-label')).toBe(
      'Power and network: Wi-Fi, 72% signal',
    );
  });

  it('sanitizes and truncates a long SSID with bidi controls', () => {
    const { el, ctx, network } = harness();
    mount(el, ctx);
    const long = `\u202E${'A'.repeat(200)}\u2069`;
    network.set({ defaultInterface: { type: 'wifi' }, defaultGateway: { ssid: long } });
    const ssid = el.querySelector<HTMLElement>('.ssid');
    expect(ssid?.textContent).toBe('A'.repeat(200));
    expect(ssid?.style.maxWidth).toBe('140px');
    expect(ssid?.style.overflow).toBe('hidden');
    expect(ssid?.style.textOverflow).toBe('ellipsis');
    expect(ssid?.style.whiteSpace).toBe('nowrap');
    expect(el.querySelector('button.power-net')?.getAttribute('aria-label')).not.toMatch(
      /[\u202A-\u202E\u2066-\u2069]/,
    );
  });

  describe('traffic history for the panel', () => {
    const emit = (bytes: number) => ({
      defaultInterface: { type: 'ethernet' },
      traffic: { received: { bytes }, transmitted: { bytes: 1 } },
    });
    const click = (el: HTMLElement) =>
      el
        .querySelector('button.power-net')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    it('accumulates samples, prunes the old ones and passes a copy on click', () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date('2026-11-19T10:00:00Z'));
        const { el, ctx, network, openPanel } = harness();
        mount(el, ctx);
        network.set({ defaultInterface: { type: 'ethernet' } }); // no traffic: skipped
        network.set(emit(100));
        const first = Date.now();
        vi.advanceTimersByTime(5000);
        network.set(emit(200));
        click(el);
        expect(openPanel).toHaveBeenLastCalledWith({
          traffic: [
            { at: first, bps: 100 * 8 + 8 },
            { at: first + 5000, bps: 200 * 8 + 8 },
          ],
        });
        const payload = openPanel.mock.lastCall?.[0] as { traffic: { bps: number }[] };
        payload.traffic[0]!.bps = -5;
        payload.traffic.pop();
        click(el);
        const again = openPanel.mock.lastCall?.[0] as { traffic: { bps: number }[] };
        expect(again.traffic).toHaveLength(2);
        expect(again.traffic[0]?.bps).toBe(808);

        vi.advanceTimersByTime(SPARK_WINDOW_MS + 1000);
        network.set(emit(300));
        click(el);
        const pruned = openPanel.mock.lastCall?.[0] as { traffic: unknown[] };
        expect(pruned.traffic).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('caps the history length', () => {
      vi.useFakeTimers();
      try {
        const { el, ctx, network, openPanel } = harness();
        mount(el, ctx);
        for (let i = 0; i < SPARK_MAX_SAMPLES + 30; i++) {
          network.set(emit(i));
          vi.advanceTimersByTime(100);
        }
        click(el);
        const payload = openPanel.mock.lastCall?.[0] as { traffic: unknown[] };
        expect(payload.traffic).toHaveLength(SPARK_MAX_SAMPLES);
      } finally {
        vi.useRealTimers();
      }
    });

    it('releases the history on unmount', () => {
      const { el, ctx, network, openPanel } = harness();
      mount(el, ctx);
      network.set(emit(1));
      unmount();
      // The fake store replays its last value on subscribe; make that value carry no traffic.
      network.set({ defaultInterface: { type: 'ethernet' } });
      mount(el, ctx);
      click(el);
      expect(openPanel).toHaveBeenLastCalledWith({ traffic: [] });
    });
  });

  it('shows all five battery levels, a charging glyph, and low and critical colors', () => {
    const { el, ctx, battery, icons, glyphs } = harness();
    mount(el, ctx);

    for (const [percent, level] of [
      [0, 0],
      [20, 1],
      [50, 2],
      [75, 3],
      [100, 4],
    ] as const) {
      battery.set({ chargePercent: percent, state: 'discharging', isCharging: false });
      expect(glyphs()).toEqual([`battery_${level}`]);
    }

    battery.set({ chargePercent: 19, state: 'discharging', isCharging: false });
    expect(icons()[0]?.closest('.axi-state-warning')).not.toBeNull();
    battery.set({ chargePercent: 9, state: 'charging', isCharging: true });
    expect(glyphs()).toEqual(['battery_charging_0']);
    expect(icons()[0]?.closest('.axi-state-critical')).not.toBeNull();
  });

  it('uses only the default interface and gateway for Wi-Fi, Ethernet, or disconnected', () => {
    const { el, ctx, network, icons, glyphs } = harness();
    mount(el, ctx);
    const interfaces = [{ type: 'wifi' }, { type: 'ethernet' }];

    for (const [signalStrength, bars] of [
      [0, 0],
      [25, 1],
      [50, 2],
      [75, 3],
      [100, 4],
    ] as const) {
      network.set({
        defaultInterface: { type: 'wifi' },
        defaultGateway: { signalStrength, ssid: 'Private Wi-Fi' },
        interfaces,
        hasErrors: true, // S10: this flag is unreliable even when output is valid.
      });
      expect(glyphs()).toEqual([`wifi_${bars}`]);
      expect(el.textContent).toBe(`${icons()[0]?.textContent ?? ''}Private Wi-Fi`);
    }

    network.set({ defaultInterface: { type: 'wifi' }, defaultGateway: null, interfaces });
    expect(glyphs()).toEqual(['wifi_0']);
    network.set({ defaultInterface: { type: 'ethernet' }, defaultGateway: null, interfaces });
    expect(glyphs()).toEqual(['ethernet']);
    network.set({ defaultInterface: null, defaultGateway: null, interfaces });
    expect(glyphs()).toEqual(['wifi_disconnected']);
  });

  it('renders no chip for absent or unusable outputs and hides only the missing battery', () => {
    const { el, ctx, battery, network, glyphs } = harness();
    mount(el, ctx);
    expect(el.childElementCount).toBe(0);

    battery.set({ chargePercent: NaN });
    network.set({ interfaces: [{ type: 'wifi' }] });
    expect(el.childElementCount).toBe(0);

    battery.set({ chargePercent: 64 });
    network.set({ defaultInterface: { type: 'ethernet' } });
    expect(glyphs()).toHaveLength(2);
    battery.set(null);
    expect(glyphs()).toEqual(['ethernet']);
    network.set(null);
    expect(el.childElementCount).toBe(0);
  });

  it('disposes both subscriptions once, removes its own DOM, and ignores later outputs', () => {
    const { el, ctx, battery, network, get, render, releaseBattery, releaseNetwork } = harness();
    const sibling = el.appendChild(document.createElement('span'));
    battery.set({ chargePercent: 64 });
    network.set({ defaultInterface: { type: 'ethernet' } });
    mount(el, ctx);
    expect(get.mock.calls.flat().sort()).toEqual(['battery', 'network']);
    expect(render).toHaveBeenCalled();
    render.mockClear();

    unmount();
    unmount();
    battery.set({ chargePercent: 82 });
    network.set({ defaultInterface: null });

    expect(releaseBattery).toHaveBeenCalledTimes(1);
    expect(releaseNetwork).toHaveBeenCalledTimes(1);
    expect(Array.from(el.children)).toEqual([sibling]);
    expect(render).not.toHaveBeenCalled();
  });
});
