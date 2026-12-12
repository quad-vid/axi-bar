import { describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { writable } from '../../core/runtime/store';
import type { SectionContext } from '../../core/sdk/types';
import { mountSection } from './section';

type TestContext = Pick<SectionContext, 'providers' | 'icons'>;

function harness() {
  const battery = writable<unknown>(null);
  const network = writable<unknown>(null);
  const release = vi.fn();
  const ctx = {
    providers: {
      get(name) {
        if (name !== 'battery' && name !== 'network') throw new Error(`unexpected ${name}`);
        const store = name === 'battery' ? battery : network;
        return {
          subscribe(run) {
            const off = store.subscribe(run);
            return () => {
              off();
              release();
            };
          },
        };
      },
    },
    icons: { render: renderIcon },
  } satisfies TestContext;
  const target = document.createElement('div');
  return { ctx, target, battery, network, release };
}

describe('power-net section', () => {
  it('renders compact battery and network rows, without a sparkline or buttons', () => {
    const { ctx, target, battery, network } = harness();
    mountSection(target, ctx);
    battery.set({
      chargePercent: 64,
      healthPercent: 91,
      state: 'discharging',
      timeTillEmpty: 182 * 60_000,
    });
    network.set({
      defaultInterface: { type: 'wifi' },
      defaultGateway: { ssid: 'MiCasa-5G', signalStrength: 72 },
      traffic: { received: { bytes: 150_000 }, transmitted: { bytes: 10_625 } },
    });
    const rows = target.querySelectorAll('.pn-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('.pn-stat')?.textContent).toBe('64 %');
    expect(rows[0]?.querySelector('.pn-left .pn-dim')?.textContent).toBe('· 3 h 02 min');
    expect(rows[0]?.lastElementChild?.textContent).toBe('Health 91 %');
    expect(target.querySelectorAll('.pn-segs i.f')).toHaveLength(3);
    expect(rows[1]?.querySelector('.pn-text')?.textContent).toBe('MiCasa-5G');
    expect(rows[1]?.querySelector('.axi-icon')).not.toBeNull();
    expect(rows[1]?.querySelector('.pn-dim')?.textContent).toBe('72 % · ↓ 1.2 Mb/s ↑ 85 kb/s');
    expect(target.querySelector('svg, button')).toBeNull();
  });

  it('updates on new emissions and shows states for Ethernet, offline and no battery', () => {
    const { ctx, target, battery, network } = harness();
    mountSection(target, ctx);
    battery.set({ chargePercent: 100, state: 'full' });
    expect(target.querySelector('.pn-left')?.textContent).toBe('100 %');
    battery.set({
      chargePercent: 20,
      state: 'charging',
      isCharging: true,
      timeTillFull: 3_600_000,
    });
    expect(target.querySelector('.pn-left')?.textContent).toBe('20 %· 1 h 00 min');
    network.set({ defaultInterface: { type: 'ethernet' }, traffic: null });
    expect(target.querySelector('.pn-icon-line .pn-text')?.textContent).toBe('Ethernet');
    expect(target.querySelector('.pn-row:last-child .pn-dim')?.textContent).toBe('↓ — ↑ —');
    network.set({ defaultInterface: null });
    expect(target.querySelector('.pn-icon-line .pn-text')?.textContent).toBe('Disconnected');

    battery.set(null);
    const empty = Array.from(target.querySelectorAll<HTMLElement>('.pn-dim')).find(
      (el) => el.textContent === 'No battery',
    );
    expect(empty?.hidden).toBe(false);
    expect(target.querySelector<HTMLElement>('.pn-row')?.hidden).toBe(true);
  });

  it('unsubscribes once on cleanup and ignores later emissions', () => {
    const { ctx, target, battery, release } = harness();
    const cleanup = mountSection(target, ctx);
    battery.set({ chargePercent: 50, state: 'discharging' });
    cleanup();
    cleanup();
    battery.set({ chargePercent: 10, state: 'discharging' });
    expect(release).toHaveBeenCalledTimes(2);
    expect(target.querySelector('.pn-stat')?.textContent).toBe('50 %');
  });
});
