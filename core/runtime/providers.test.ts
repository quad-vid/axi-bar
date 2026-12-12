import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProviders } from './providers';
import { createZebarFake } from './zebar.fake';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('providers', () => {
  it('shares one zebar provider per type and ref-counts subscribers', () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    const a = vi.fn();
    const b = vi.fn();
    const offA = p.get('cpu').subscribe(a);
    const offB = p.get('cpu').subscribe(b);
    expect(fake.providers).toHaveLength(1);
    expect(fake.providers[0]?.config).toEqual({ type: 'cpu' });
    fake.providers[0]?.emitOutput({ usage: 12 });
    expect(a).toHaveBeenLastCalledWith({ usage: 12 });
    expect(b).toHaveBeenLastCalledWith({ usage: 12 });
    offA();
    expect(fake.providers[0]?.stopped).toBe(false);
    offB();
    expect(fake.providers[0]?.stopped).toBe(true);
  });

  it('a late subscriber receives the latest value immediately', () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    p.get('memory').subscribe(() => undefined);
    fake.providers[0]?.emitOutput({ used: 1 });
    const late = vi.fn();
    p.get('memory').subscribe(late);
    expect(late).toHaveBeenCalledWith({ used: 1 });
    expect(fake.providers).toHaveLength(1);
  });

  it('starts with null and creates a fresh provider after full unsubscribe', () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    const seen = vi.fn();
    const off = p.get('date').subscribe(seen);
    expect(seen).toHaveBeenCalledWith(null);
    off();
    p.get('date').subscribe(() => undefined);
    expect(fake.providers).toHaveLength(2);
  });

  it('keeps separate providers per type', () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    p.get('cpu').subscribe(() => undefined);
    p.get('memory').subscribe(() => undefined);
    expect(fake.providers.map((x) => x.config.type)).toEqual(['cpu', 'memory']);
  });

  it('network exposes only defaultInterface, defaultGateway and traffic (S10)', () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    const seen = vi.fn();
    p.get('network').subscribe(seen);
    fake.providers[0]?.emitOutput({
      defaultInterface: { type: 'wifi' },
      defaultGateway: { ssid: 'x', signalStrength: 80 },
      interfaces: [{ type: 'wifi' }],
      traffic: { received: 1 },
    });
    expect(seen).toHaveBeenLastCalledWith({
      defaultInterface: { type: 'wifi' },
      defaultGateway: { ssid: 'x', signalStrength: 80 },
      traffic: null,
    });
  });

  it('network exposes only the narrowed traffic bytes as fresh objects', () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    const seen = vi.fn();
    p.get('network').subscribe(seen);
    const traffic = {
      received: { bytes: 10, siValue: 1, siUnit: 'B' },
      transmitted: { bytes: 2, siValue: 2, siUnit: 'B' },
      totalReceived: { bytes: 999 },
      totalTransmitted: { bytes: 888 },
    };
    fake.providers[0]?.emitOutput({ defaultInterface: null, interfaces: [], traffic });
    expect(seen).toHaveBeenLastCalledWith({
      defaultInterface: null,
      defaultGateway: null,
      traffic: { received: { bytes: 10 }, transmitted: { bytes: 2 } },
    });
    const projected = seen.mock.lastCall?.[0] as { traffic: typeof traffic };
    expect(projected.traffic).not.toBe(traffic);
    expect(projected.traffic.received).not.toBe(traffic.received);
    expect(projected.traffic).not.toHaveProperty('totalReceived');
    expect(projected.traffic.received).not.toHaveProperty('siValue');
  });

  it.each([
    ['negative', { received: { bytes: -1 }, transmitted: { bytes: 2 } }],
    ['non-finite', { received: { bytes: Infinity }, transmitted: { bytes: 2 } }],
    ['string', { received: { bytes: '10' }, transmitted: { bytes: 2 } }],
    ['missing side', { received: { bytes: 10 } }],
    ['non-object', 'lots'],
  ])('network projects malformed traffic (%s) as null', (_label, traffic) => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    const seen = vi.fn();
    p.get('network').subscribe(seen);
    fake.providers[0]?.emitOutput({ defaultInterface: null, traffic });
    expect(seen).toHaveBeenLastCalledWith({
      defaultInterface: null,
      defaultGateway: null,
      traffic: null,
    });
  });

  it('network projection tolerates a missing gateway and non-object outputs', () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    const seen = vi.fn();
    p.get('network').subscribe(seen);
    fake.providers[0]?.emitOutput({ defaultInterface: null });
    expect(seen).toHaveBeenLastCalledWith({
      defaultInterface: null,
      defaultGateway: null,
      traffic: null,
    });
    fake.providers[0]?.emitOutput(null);
    expect(seen).toHaveBeenLastCalledWith(null);
  });

  describe('workspace focus', () => {
    it('uses the existing provider without exposing generic commands in its snapshots', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      const seen = vi.fn();
      const off = p.get('glazewm').subscribe(seen);
      const output = { currentWorkspaces: [], runCommand: vi.fn().mockResolvedValue({}) };
      fake.providers[0]?.emitOutput(output);

      expect(seen).toHaveBeenLastCalledWith({ currentWorkspaces: [] });
      await expect(p.runWorkspaceFocus('focus --workspace 1')).resolves.toBeUndefined();
      expect(output.runCommand).toHaveBeenCalledExactlyOnceWith('focus --workspace 1');
      expect(output.runCommand.mock.contexts).toEqual([output]);
      expect(fake.providers).toHaveLength(1);
      expect(fake.calls).toHaveLength(0);
      off();
    });

    it('rejects non-focus commands even when GlazeWM is ready', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      const off = p.get('glazewm').subscribe(() => undefined);
      const runCommand = vi.fn();
      fake.providers[0]?.emitOutput({ runCommand });

      await expect(p.runWorkspaceFocus('move --workspace 1')).rejects.toThrow(/workspace focus/i);
      expect(runCommand).not.toHaveBeenCalled();
      off();
    });

    it('fails when the shared provider is absent, not ready, or lacks runCommand', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      const command = 'focus --workspace 1';

      await expect(p.runWorkspaceFocus(command)).rejects.toThrow(/GlazeWM.*not available/i);
      expect(fake.providers).toHaveLength(0);

      const off = p.get('glazewm').subscribe(() => undefined);
      await expect(p.runWorkspaceFocus(command)).rejects.toThrow(/GlazeWM.*not available/i);
      fake.providers[0]?.emitOutput({ runCommand: true });
      await expect(p.runWorkspaceFocus(command)).rejects.toThrow(/GlazeWM.*not available/i);
      off();
    });
  });

  describe('retry with backoff', () => {
    it('restarts after 1 s, 5 s, 30 s, then every 2 min while errors continue', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      p.get('battery').subscribe(() => undefined);
      const prov = fake.providers[0];
      prov?.emitError('boom');
      await vi.advanceTimersByTimeAsync(999);
      expect(prov?.restarts).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(prov?.restarts).toBe(1);
      prov?.emitError('boom');
      await vi.advanceTimersByTimeAsync(4999);
      expect(prov?.restarts).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(prov?.restarts).toBe(2);
      prov?.emitError('boom');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(prov?.restarts).toBe(3);
      prov?.emitError('boom');
      await vi.advanceTimersByTimeAsync(119_999);
      expect(prov?.restarts).toBe(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(prov?.restarts).toBe(4);
      prov?.emitError('boom');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(prov?.restarts).toBe(5);
    });

    it('does not stack retries on repeated errors', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      p.get('battery').subscribe(() => undefined);
      const prov = fake.providers[0];
      prov?.emitError('a');
      prov?.emitError('b');
      prov?.emitError('c');
      await vi.advanceTimersByTimeAsync(1000);
      expect(prov?.restarts).toBe(1);
    });

    it('a successful output resets the backoff', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      p.get('battery').subscribe(() => undefined);
      const prov = fake.providers[0];
      prov?.emitError('x');
      await vi.advanceTimersByTimeAsync(1000);
      prov?.emitError('x');
      await vi.advanceTimersByTimeAsync(5000);
      expect(prov?.restarts).toBe(2);
      prov?.emitOutput({ chargePercent: 50 });
      prov?.emitError('x');
      await vi.advanceTimersByTimeAsync(1000);
      expect(prov?.restarts).toBe(3);
    });

    it('an output cancels a pending retry', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      p.get('battery').subscribe(() => undefined);
      const prov = fake.providers[0];
      prov?.emitError('x');
      prov?.emitOutput({ ok: true });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(prov?.restarts).toBe(0);
    });

    it('a rejected restart schedules the next, longer, retry', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      p.get('battery').subscribe(() => undefined);
      const prov = fake.providers[0];
      prov?.failRestarts(true);
      prov?.emitError('x');
      await vi.advanceTimersByTimeAsync(1000);
      expect(prov?.restarts).toBe(1);
      await vi.advanceTimersByTimeAsync(4999);
      expect(prov?.restarts).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(prov?.restarts).toBe(2);
    });

    it('unsubscribing cancels pending retries', async () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      const off = p.get('battery').subscribe(() => undefined);
      const prov = fake.providers[0];
      prov?.emitError('x');
      off();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(prov?.restarts).toBe(0);
    });

    it('a provider that fails to be created retries creation with backoff', async () => {
      const fake = createZebarFake();
      fake.failNextCreateProvider('bad config');
      const p = createProviders(fake);
      const seen = vi.fn();
      const off = p.get('battery').subscribe(seen);
      expect(fake.providers).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1000);
      expect(fake.providers).toHaveLength(1);
      fake.providers[0]?.emitOutput({ chargePercent: 1 });
      expect(seen).toHaveBeenLastCalledWith({ chargePercent: 1 });
      off();
    });
  });

  describe('errors', () => {
    it('exposes the per-provider error (errorMap), keeps the last good value, and clears on output', () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      const value = vi.fn();
      const error = vi.fn();
      p.get('battery').subscribe(value);
      p.error('battery').subscribe(error);
      fake.providers[0]?.emitOutput({ chargePercent: 40 });
      fake.providers[0]?.emitError('No battery');
      expect(error).toHaveBeenLastCalledWith('No battery');
      expect(value).toHaveBeenLastCalledWith({ chargePercent: 40 });
      fake.providers[0]?.emitOutput({ chargePercent: 41 });
      expect(error).toHaveBeenLastCalledWith(null);
    });

    it('error() alone does not keep a provider alive', () => {
      const fake = createZebarFake();
      const p = createProviders(fake);
      const off = p.error('cpu').subscribe(() => undefined);
      expect(fake.providers).toHaveLength(1);
      off();
      expect(fake.providers[0]?.stopped).toBe(true);
    });

    it('surfaces the message when the provider could not be created', () => {
      const fake = createZebarFake();
      fake.failNextCreateProvider('bad config');
      const p = createProviders(fake);
      const error = vi.fn();
      p.error('cpu').subscribe(error);
      expect(error).toHaveBeenLastCalledWith('bad config');
    });
  });

  it('stopAll stops every live provider and forgets them', () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    p.get('cpu').subscribe(() => undefined);
    p.get('memory').subscribe(() => undefined);
    p.stopAll();
    expect(fake.providers.every((x) => x.stopped)).toBe(true);
  });

  it('ignores a stop() rejection', async () => {
    const fake = createZebarFake();
    const p = createProviders(fake);
    const off = p.get('cpu').subscribe(() => undefined);
    const prov = fake.providers[0];
    if (prov) prov.stop = () => Promise.reject(new Error('x'));
    off();
    await vi.advanceTimersByTimeAsync(0);
  });
});
