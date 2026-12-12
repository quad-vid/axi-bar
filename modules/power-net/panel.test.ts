import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { writable } from '../../core/runtime/store';
import type { ExecResult } from '../../core/sdk';
import type { PanelContext } from '../../core/sdk/types';
import { mountPanel } from './panel';
import { SPARK_MAX_SAMPLES, SPARK_WINDOW_MS } from './model';

type TestContext = Pick<PanelContext, 'providers' | 'icons' | 'exec' | 'log' | 'payload'>;

const OK: ExecResult = { stdout: '', stderr: '', code: 0 };

function harness(exec: TestContext['exec'] = () => Promise.resolve(OK), payload?: unknown) {
  const battery = writable<unknown>(null);
  const network = writable<unknown>(null);
  const releases = { battery: vi.fn(), network: vi.fn() };
  const execMock = vi.fn<TestContext['exec']>(exec);
  const warn = vi.fn<(...a: unknown[]) => void>();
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
              releases[name]();
            };
          },
        };
      },
    },
    icons: { render: renderIcon },
    exec: execMock,
    log: { info: vi.fn(), warn, error: vi.fn() },
    payload,
  } satisfies TestContext;
  const target = document.createElement('div');
  document.body.append(target);
  return { ctx, target, battery, network, releases, execMock, warn };
}

const wifi = (extra: Record<string, unknown> = {}) => ({
  defaultInterface: { type: 'wifi', ipv4Addresses: ['192.168.1.34/24'] },
  defaultGateway: { ssid: 'MiCasa-5G', signalStrength: 72 },
  traffic: { received: { bytes: 150_000 }, transmitted: { bytes: 10_625 } },
  ...extra,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-19T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const text = (el: Element, selector: string) => el.querySelector(selector)?.textContent;

describe('power-net panel', () => {
  it('renders the battery card', () => {
    const { ctx, target, battery } = harness();
    mountPanel(target, ctx);
    battery.set({
      chargePercent: 64,
      healthPercent: 91,
      state: 'discharging',
      isCharging: false,
      timeTillEmpty: 182 * 60_000,
    });
    const card = target.querySelector('[data-card="battery"]');
    expect(card?.textContent).toContain('Battery');
    expect(text(card!, '.pn-big')).toBe('64%');
    expect(card?.textContent).toContain('Health 91 %');
    expect(card?.querySelectorAll('.pn-segs i.f')).toHaveLength(3);
    expect(card?.querySelectorAll('.pn-segs i')).toHaveLength(5);
    expect(card?.textContent).toContain('Discharging · 3 h 02 min left');
    expect(card?.querySelector('button')?.textContent).toBe('Power options');
  });

  it('shows "No battery" without a charge reading', () => {
    const { ctx, target, battery } = harness();
    mountPanel(target, ctx);
    battery.set({ state: 'unknown' });
    const card = target.querySelector('[data-card="battery"]');
    expect(card?.textContent).toContain('No battery');
    expect(card?.querySelector('.pn-big')).toBeNull();
  });

  it('renders the Wi-Fi network card with the IP without prefix and the rates', () => {
    const { ctx, target, network } = harness();
    mountPanel(target, ctx);
    network.set(wifi());
    const card = target.querySelector('[data-card="network"]')!;
    expect(text(card, '.pn-title')).toBe('Wi-Fi · MiCasa-5G');
    expect(card.textContent).toContain('Signal 72 %');
    expect(text(card, '.pn-mono')).toBe('192.168.1.34');
    expect(text(card, '.pn-down')).toBe('↓ 1.2 Mb/s');
    expect(text(card, '.pn-up')).toBe('↑ 85 kb/s');
    expect(card.querySelector('button')?.textContent).toBe('Wi-Fi settings');
  });

  it('handles Ethernet, disconnected and null traffic', () => {
    const { ctx, target, network } = harness();
    mountPanel(target, ctx);
    const card = target.querySelector('[data-card="network"]')!;
    network.set({
      defaultInterface: { type: 'ethernet', ipv4Addresses: ['10.0.0.5/8'] },
      traffic: null,
    });
    expect(text(card, '.pn-title')).toBe('Ethernet');
    expect(text(card, '.pn-down')).toBe('↓ —');
    expect(card.querySelector('button')?.textContent).toBe('Network settings');
    network.set({ defaultInterface: null, defaultGateway: null, traffic: null });
    expect(text(card, '.pn-title')).toBe('Disconnected');
    expect(card.querySelector<HTMLElement>('.pn-mono')?.parentElement?.hidden).toBe(true);
  });

  it('updates on new emissions and grows the sparkline, capped at five minutes', () => {
    const { ctx, target, network } = harness();
    mountPanel(target, ctx);
    const line = () => target.querySelector('.pn-spark path:last-child')?.getAttribute('d') ?? '';
    expect(line()).toBe('');
    network.set(wifi());
    expect(line()).toBe('');
    const counts: number[] = [];
    for (let i = 1; i <= 3; i++) {
      vi.advanceTimersByTime(60_000);
      network.set(wifi());
      counts.push(line().split('L').length);
    }
    expect(counts).toEqual([2, 3, 4]);
    // Ten more minutes: only samples within the last five minutes remain.
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(30_000);
      network.set(wifi());
    }
    const points = line().split('L').length;
    expect(points).toBeLessThanOrEqual(SPARK_WINDOW_MS / 30_000 + 1);
    expect(points).toBeGreaterThan(2);
    expect(target.querySelector('.pn-spark')?.getAttribute('aria-label')).toBe(
      'Traffic over the last 5 minutes',
    );
  });

  describe('history payload from the bar', () => {
    const history = (count = 5, step = 10_000) => ({
      traffic: Array.from({ length: count }, (_, i) => ({
        at: Date.now() - (count - i) * step,
        bps: 1000 * (i + 1),
      })),
    });
    const line = (target: Element) =>
      target.querySelector('.pn-spark path:last-child')?.getAttribute('d') ?? '';

    it('draws the sparkline immediately from the payload, before any emission', () => {
      const { ctx, target } = harness(undefined, history());
      mountPanel(target, ctx);
      expect(line(target).split('L')).toHaveLength(5);
    });

    it('keeps appending live emissions after the seed', () => {
      const { ctx, target, network } = harness(undefined, history());
      mountPanel(target, ctx);
      network.set(wifi());
      expect(line(target).split('L')).toHaveLength(6);
    });

    it('ignores malformed payloads and malformed entries', () => {
      for (const bad of [undefined, null, 'x', 7, [], { traffic: 'x' }, { traffic: {} }]) {
        const { ctx, target } = harness(undefined, bad);
        mountPanel(target, ctx);
        expect(line(target)).toBe('');
      }
      const now = Date.now();
      const { ctx, target } = harness(undefined, {
        traffic: [
          null,
          1,
          { at: now, bps: -1 },
          { at: NaN, bps: 1 },
          { at: now, bps: Infinity },
          { at: '1', bps: 1 },
          { at: now - SPARK_WINDOW_MS - 1, bps: 5 },
          { at: now - 1000, bps: 5 },
        ],
      });
      mountPanel(target, ctx);
      // Only one valid entry survives: not enough for a path.
      expect(line(target)).toBe('');
    });

    it('caps the seeded history', () => {
      const now = Date.now();
      const traffic = Array.from({ length: 1000 }, (_, i) => ({ at: now - 1000 + i, bps: i }));
      const { ctx, target } = harness(undefined, { traffic });
      mountPanel(target, ctx);
      expect(line(target).split('L')).toHaveLength(SPARK_MAX_SAMPLES);
    });

    it('draws immediately on a re-mount with a payload, after cleanup', () => {
      const first = harness(undefined, history());
      const cleanup = mountPanel(first.target, first.ctx);
      first.network.set(wifi());
      cleanup();
      const second = harness(undefined, history(3));
      mountPanel(second.target, second.ctx);
      expect(line(second.target).split('L')).toHaveLength(3);
    });
  });

  it('runs the matching exec from each button', () => {
    const { ctx, target, network, execMock } = harness();
    mountPanel(target, ctx);
    network.set(wifi());
    const buttons = target.querySelectorAll('button');
    buttons[0]?.click();
    buttons[1]?.click();
    network.set({ defaultInterface: null });
    buttons[1]?.click();
    expect(execMock.mock.calls.map((call) => call[0])).toEqual([
      'power-options',
      'wifi-settings',
      'network-settings',
    ]);
  });

  it('logs a rejected exec and keeps the panel working', async () => {
    const { ctx, target, network, warn } = harness(() => Promise.reject(new Error('denied')));
    mountPanel(target, ctx);
    target.querySelector('button')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('denied'));
    network.set(wifi());
    expect(text(target, '.pn-title')).toBe('Wi-Fi · MiCasa-5G');
  });

  it('logs a synchronous exec throw', () => {
    const { ctx, target, warn } = harness(() => {
      throw new Error('no exec');
    });
    mountPanel(target, ctx);
    target.querySelector('button')?.click();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no exec'));
  });

  it('injects its stylesheet once and unsubscribes on cleanup', () => {
    const { ctx, target, battery, network, releases } = harness();
    const cleanup = mountPanel(target, ctx);
    mountPanel(document.createElement('div'), ctx)();
    expect(document.querySelectorAll('style#axi-power-net-styles')).toHaveLength(1);

    cleanup();
    cleanup();
    expect(releases.battery).toHaveBeenCalledTimes(2);
    expect(releases.network).toHaveBeenCalledTimes(2);
    battery.set({ chargePercent: 10 });
    network.set(wifi());
    expect(target.querySelector('.pn-big')?.textContent).not.toBe('10%');
  });
});
