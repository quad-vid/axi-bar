import { describe, expect, it } from 'vitest';
import { CSS } from './styles';
import {
  batteryStatus,
  formatDuration,
  formatRate,
  networkButton,
  networkTitle,
  pruneSamples,
  readBattery,
  readNetwork,
  readRates,
  readTrafficPayload,
  segments,
  sparkPaths,
  stripPrefix,
  SPARK_MAX_SAMPLES,
  SPARK_WINDOW_MS,
} from './model';

describe('formatDuration', () => {
  it('formats hours and minutes, minutes only, and rejects garbage', () => {
    expect(formatDuration(3 * 3_600_000 + 2 * 60_000)).toBe('3 h 02 min');
    expect(formatDuration(45 * 60_000)).toBe('45 min');
    expect(formatDuration(60 * 60_000)).toBe('1 h 00 min');
    expect(formatDuration(null)).toBeUndefined();
    expect(formatDuration(0)).toBeUndefined();
    expect(formatDuration(NaN)).toBeUndefined();
    expect(formatDuration('5')).toBeUndefined();
  });
});

describe('SSID safety', () => {
  const wifi = (ssid: string) =>
    readNetwork({ defaultInterface: { type: 'wifi' }, defaultGateway: { ssid } });

  it('strips bidi embedding, override and isolate controls and trims', () => {
    expect(wifi('\u202Eevil\u202C Net').ssid).toBe('evil Net');
    expect(wifi(' \u2066A\u2067B\u2068C\u2069 ').ssid).toBe('ABC');
    expect(wifi('\u202A\u202B\u202D\u202E').ssid).toBeUndefined();
    expect(
      readNetwork({
        defaultInterface: { type: 'wifi' },
        defaultGateway: { ssid: `\u202E${'x'.repeat(500)}` },
      }).ssid,
    ).toBe('x'.repeat(500));
  });

  it('ships truncation rules for the panel title and the section text', () => {
    for (const selector of ['.pn-title', '.pn-text']) {
      const rule = new RegExp(`${selector.replace('.', '\\.')} \\{([^}]*)\\}`).exec(CSS)?.[1] ?? '';
      expect(rule).toContain('max-width');
      expect(rule).toContain('overflow: hidden');
      expect(rule).toContain('text-overflow: ellipsis');
      expect(rule).toContain('white-space: nowrap');
    }
  });
});

describe('readTrafficPayload', () => {
  it('keeps valid entries in the window, sorted and capped', () => {
    const now = 1_000_000_000;
    const traffic = [
      { at: now - 10, bps: 2 },
      { at: now - 20, bps: 1 },
      { at: now - SPARK_WINDOW_MS - 1, bps: 9 },
      { at: now, bps: -1 },
      { at: now, bps: Number.NaN },
      'x',
    ];
    expect(readTrafficPayload({ traffic }, now)).toEqual([
      { at: now - 20, bps: 1 },
      { at: now - 10, bps: 2 },
    ]);
    expect(readTrafficPayload(null, now)).toEqual([]);
    const many = Array.from({ length: 500 }, (_, i) => ({ at: now - 500 + i, bps: i }));
    expect(readTrafficPayload({ traffic: many }, now)).toHaveLength(SPARK_MAX_SAMPLES);
  });
});

describe('segments', () => {
  it('fills round(charge / 20) of five', () => {
    expect([0, 9, 10, 64, 90, 100].map(segments)).toEqual([0, 0, 1, 3, 5, 5]);
    expect(segments(undefined)).toBe(0);
    expect(segments(NaN)).toBe(0);
  });
});

describe('battery', () => {
  it('reads discharging, charging, full and unknown states', () => {
    const discharging = readBattery({
      chargePercent: 64,
      healthPercent: 91,
      state: 'discharging',
      isCharging: false,
      timeTillEmpty: 3 * 3_600_000 + 2 * 60_000,
      timeTillFull: null,
    });
    expect(discharging).toMatchObject({ charge: 64, health: 91, charging: false });
    expect(batteryStatus(discharging)).toBe('Discharging · 3 h 02 min left');

    const charging = readBattery({
      chargePercent: 50,
      state: 'charging',
      isCharging: true,
      timeTillFull: 70 * 60_000,
    });
    expect(batteryStatus(charging)).toBe('Charging · 1 h 10 min to full');

    expect(batteryStatus(readBattery({ chargePercent: 100, state: 'full', timeTillFull: 5 }))).toBe(
      'Full',
    );
    expect(batteryStatus(readBattery({ chargePercent: 40, state: 'discharging' }))).toBe(
      'Discharging',
    );
    expect(batteryStatus(readBattery({ chargePercent: 40, state: 'weird' }))).toBe('Unknown');
    expect(batteryStatus(readBattery('garbage'))).toBe('Unknown');
  });

  it('has no charge without a usable reading', () => {
    expect(readBattery(null).charge).toBeUndefined();
    expect(readBattery({ chargePercent: NaN }).charge).toBeUndefined();
    expect(readBattery({ chargePercent: 140, healthPercent: -1 })).not.toHaveProperty('health');
  });
});

describe('network', () => {
  it('strips the prefix length', () => {
    expect(stripPrefix('192.168.1.34/24')).toBe('192.168.1.34');
    expect(stripPrefix('10.0.0.2')).toBe('10.0.0.2');
  });

  it('reads Wi-Fi, Ethernet, disconnected and unknown states from the default route only', () => {
    const wifi = readNetwork({
      defaultInterface: { type: 'wifi', ipv4Addresses: ['192.168.1.34/24'] },
      defaultGateway: { ssid: ' MiCasa-5G ', signalStrength: 72 },
      interfaces: [{ type: 'ethernet', ipv4Addresses: ['1.1.1.1/8'] }],
    });
    expect(wifi).toEqual({ kind: 'wifi', ssid: 'MiCasa-5G', signal: 72, ip: '192.168.1.34' });
    expect(networkTitle(wifi)).toBe('Wi-Fi · MiCasa-5G');
    expect(networkButton(wifi)).toEqual({ label: 'Wi-Fi settings', exec: 'wifi-settings' });

    const ethernet = readNetwork({ defaultInterface: { type: 'ethernet', ipv4Addresses: [] } });
    expect(ethernet).toEqual({ kind: 'ethernet' });
    expect(networkTitle(ethernet)).toBe('Ethernet');
    expect(networkButton(ethernet).exec).toBe('network-settings');

    const off = readNetwork({ defaultInterface: null, defaultGateway: null });
    expect(networkTitle(off)).toBe('Disconnected');
    expect(networkButton(off)).toEqual({ label: 'Network settings', exec: 'network-settings' });

    expect(readNetwork(undefined).kind).toBe('unknown');
    expect(
      readNetwork({ defaultInterface: { type: 'wifi' }, defaultGateway: { ssid: null } }),
    ).toEqual({
      kind: 'wifi',
    });
  });
});

describe('formatRate', () => {
  it('uses b/s, kb/s, Mb/s and Gb/s with a dot decimal below 10', () => {
    expect(formatRate(0)).toBe('0 b/s');
    expect(formatRate(950)).toBe('950 b/s');
    expect(formatRate(85_000)).toBe('85 kb/s');
    expect(formatRate(1_200_000)).toBe('1.2 Mb/s');
    expect(formatRate(1_000)).toBe('1 kb/s');
    expect(formatRate(12_400_000)).toBe('12 Mb/s');
    expect(formatRate(2_500_000_000)).toBe('2.5 Gb/s');
    expect(formatRate(999_900)).toBe('1 Mb/s');
  });

  it('shows a dash for missing or invalid rates', () => {
    expect(formatRate(undefined)).toBe('—');
    expect(formatRate(NaN)).toBe('—');
    expect(formatRate(-1)).toBe('—');
  });
});

describe('readRates', () => {
  const traffic = (received: number, transmitted: number) => ({
    traffic: { received: { bytes: received }, transmitted: { bytes: transmitted } },
  });

  it('converts the per-second byte counts Zebar reports into bits per second', () => {
    // Zebar 3.3.1 already divides by its refresh interval (network_provider.rs).
    expect(readRates(traffic(0, 0))).toEqual({ down: 0, up: 0 });
    expect(readRates(traffic(125_000, 500))).toEqual({ down: 1_000_000, up: 4000 });
  });

  it('returns undefined for null or malformed traffic', () => {
    expect(readRates({ traffic: null })).toBeUndefined();
    expect(readRates({ traffic: { received: { bytes: 'x' } } })).toBeUndefined();
    expect(
      readRates({ traffic: { received: { bytes: -1 }, transmitted: { bytes: 0 } } }),
    ).toBeUndefined();
    expect(readRates(null)).toBeUndefined();
  });
});

describe('sparkline', () => {
  it('needs two samples and keeps points inside the viewBox', () => {
    expect(sparkPaths([{ at: 1, bps: 5 }], 1)).toBeUndefined();
    const now = 1_000_000;
    const paths = sparkPaths(
      [
        { at: now - 1000, bps: 10 },
        { at: now, bps: 100 },
      ],
      now,
    );
    expect(paths?.line).toMatch(/^M[\d. ]+ L[\d. ]+$/u);
    expect(paths?.area.endsWith('Z')).toBe(true);
  });

  it('prunes samples older than five minutes', () => {
    const now = 10 * 60_000;
    const samples = [
      { at: now - SPARK_WINDOW_MS - 1, bps: 1 },
      { at: now - SPARK_WINDOW_MS, bps: 2 },
      { at: now, bps: 3 },
    ];
    pruneSamples(samples, now);
    expect(samples.map((s) => s.bps)).toEqual([2, 3]);
  });
});
