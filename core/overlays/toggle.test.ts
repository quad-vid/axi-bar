import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBus, type Bus } from '../bus/bus';
import { createChannelHub, type ChannelHub } from '../bus/channel.fake';
import { createZebarFake, type ZebarFake } from '../runtime/zebar.fake';
import { OVERLAY_TOPICS } from './protocol';
import { TOGGLE_CLOSE_DELAY_MS, bootSidebarToggle } from './toggle';

const log = {
  info: vi.fn<(m: string) => void>(),
  warn: vi.fn<(m: string) => void>(),
  error: vi.fn<(m: string) => void>(),
};

let hub: ChannelHub;
let buses: Bus[];
let zebar: ZebarFake;
let received: unknown[];
/** A bar's side of the bus. */
let listener: Bus;

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function boot(port: Parameters<typeof bootSidebarToggle>[0]['port'] = zebar): () => void {
  const bus = createBus({ from: 'toggle-win', channelFactory: hub.factory, log });
  buses.push(bus);
  return bootSidebarToggle({ bus, port, log });
}

beforeEach(() => {
  vi.useFakeTimers();
  hub = createChannelHub();
  buses = [];
  received = [];
  Object.values(log).forEach((f) => {
    f.mockClear();
  });
  zebar = createZebarFake();
  listener = createBus({ from: 'bar-a', channelFactory: hub.factory, log });
  buses.push(listener);
  listener.on(OVERLAY_TOPICS.sidebarToggle, (data) => received.push(data));
});

afterEach(() => {
  buses.forEach((b) => {
    b.close();
  });
  vi.useRealTimers();
});

describe('bootSidebarToggle', () => {
  it('waits about 150 ms before closing', () => {
    expect(TOGGLE_CLOSE_DELAY_MS).toBe(150);
  });

  it('emits axi:sidebar:toggle with an empty payload on boot', async () => {
    boot();
    await flush();
    expect(received).toEqual([{}]);
  });

  it('emits exactly once', async () => {
    boot();
    await vi.advanceTimersByTimeAsync(TOGGLE_CLOSE_DELAY_MS * 4);
    expect(received).toHaveLength(1);
  });

  it('does not close itself before the delay, so the message can be delivered', async () => {
    boot();
    await vi.advanceTimersByTimeAsync(TOGGLE_CLOSE_DELAY_MS - 1);
    expect(zebar.closed).toBe(0);
  });

  it('closes itself once after the delay', async () => {
    boot();
    await vi.advanceTimersByTimeAsync(TOGGLE_CLOSE_DELAY_MS);
    expect(zebar.closed).toBe(1);
    await vi.advanceTimersByTimeAsync(TOGGLE_CLOSE_DELAY_MS * 4);
    expect(zebar.closed).toBe(1);
  });

  it('a closeSelf rejection is logged, never thrown', async () => {
    const port = { closeSelf: () => Promise.reject(new Error('gone')) };
    boot(port);
    await vi.advanceTimersByTimeAsync(TOGGLE_CLOSE_DELAY_MS);
    await flush();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('gone'));
  });

  it('the disposer cancels a pending close', async () => {
    const dispose = boot();
    dispose();
    await vi.advanceTimersByTimeAsync(TOGGLE_CLOSE_DELAY_MS * 2);
    expect(zebar.closed).toBe(0);
  });

  it('never answers the overlay protocol (no hello, no opened)', async () => {
    const topics: string[] = [];
    for (const topic of Object.values(OVERLAY_TOPICS)) {
      if (topic !== OVERLAY_TOPICS.sidebarToggle) listener.on(topic, () => topics.push(topic));
    }
    boot();
    await vi.advanceTimersByTimeAsync(TOGGLE_CLOSE_DELAY_MS * 2);
    expect(topics).toEqual([]);
  });
});
