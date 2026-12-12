import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBus, type Bus } from '../bus/bus';
import { createChannelHub, type ChannelHub } from '../bus/channel.fake';
import type { MonitorInfo } from '../runtime/zebar';
import { createZebarFake, type ZebarFake } from '../runtime/zebar.fake';
import { stagePlacement } from './placement';
import {
  STAGE_LOCK_KEY,
  STAGE_LOCK_MS,
  STAGE_PING_MS,
  STAGE_TOPICS,
  attachStageWindow,
  createStageLauncher,
  stageMonitor,
} from './stage';

const monitor = (name: string | null, x = 0): MonitorInfo => ({
  name,
  position: { x, y: 0 },
  size: { width: 1920, height: 1080 },
  scaleFactor: 1,
  workArea: { x, y: 40, width: 1920, height: 1040 },
});

let hub: ChannelHub;
let buses: Bus[];
let store: Map<string, string>;
const storage = {
  getItem: (key: string): string | null => store.get(key) ?? null,
  setItem: (key: string, value: string): void => {
    store.set(key, value);
  },
};
const bus = (from: string): Bus => {
  const b = createBus({ from, channelFactory: hub.factory });
  buses.push(b);
  return b;
};
/** The port of a bar (or panel, sidebar) on `name`. */
const portOn = (name: string | null, x = 0): ZebarFake => {
  const fake = createZebarFake();
  fake.setMonitor(monitor(name, x));
  return fake;
};
const open = async (launcher: ReturnType<typeof createStageLauncher>): Promise<void> => {
  const done = launcher.open();
  await vi.advanceTimersByTimeAsync(STAGE_PING_MS);
  await done;
};

beforeEach(() => {
  vi.useFakeTimers();
  hub = createChannelHub();
  buses = [];
  store = new Map();
});
afterEach(() => {
  for (const b of buses) b.close();
  vi.useRealTimers();
});

describe('stage launcher', () => {
  it('starts the stage on the monitor of the calling window', async () => {
    const port = portOn('\\\\.\\DISPLAY2', 1920);
    await open(createStageLauncher({ port, bus: bus('bar'), storage }));
    expect(port.widgets).toEqual([
      { name: 'stage', placement: stagePlacement(monitor('\\\\.\\DISPLAY2', 1920)) },
    ]);
    expect(port.widgets[0]?.placement.monitorSelection).toEqual({
      type: 'name',
      match: '\\\\.\\DISPLAY2',
    });
    expect(store.get(`${STAGE_LOCK_KEY}:\\\\.\\DISPLAY2`)).toBe(String(Date.now()));
  });

  it('does not start a second stage on a monitor that already has one', async () => {
    attachStageWindow({
      bus: bus('stage'),
      port: createZebarFake(),
      monitor: 'A',
      target: new EventTarget(),
    });
    const port = portOn('A');
    await open(createStageLauncher({ port, bus: bus('bar'), storage }));
    expect(port.widgets).toEqual([]);
  });

  it('a stage on another monitor does not count: each monitor gets its own', async () => {
    attachStageWindow({
      bus: bus('stage-a'),
      port: createZebarFake(),
      monitor: 'A',
      target: new EventTarget(),
    });
    const port = portOn('B', 1920);
    await open(createStageLauncher({ port, bus: bus('bar-b'), storage }));
    expect(port.widgets).toHaveLength(1);
  });

  it('shares one pending open and respects another window lock for the same monitor', async () => {
    store.set(`${STAGE_LOCK_KEY}:A`, String(Date.now()));
    const port = portOn('A');
    const launcher = createStageLauncher({ port, bus: bus('bar'), storage });
    const a = launcher.open();
    expect(launcher.open()).toBe(a);
    await vi.advanceTimersByTimeAsync(STAGE_PING_MS);
    await a;
    expect(port.widgets).toEqual([]);
    await vi.advanceTimersByTimeAsync(STAGE_LOCK_MS);
    await open(launcher);
    expect(port.widgets).toHaveLength(1);
  });

  it('close closes only the stage of its own monitor and clears its lock', async () => {
    const stageA = createZebarFake();
    const stageB = createZebarFake();
    attachStageWindow({
      bus: bus('stage-a'),
      port: stageA,
      monitor: 'A',
      target: new EventTarget(),
    });
    attachStageWindow({
      bus: bus('stage-b'),
      port: stageB,
      monitor: 'B',
      target: new EventTarget(),
    });
    const launcher = createStageLauncher({ port: portOn('B'), bus: bus('bar-b'), storage });
    launcher.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(stageA.closed).toBe(0);
    expect(stageB.closed).toBe(1);
    expect(store.get(`${STAGE_LOCK_KEY}:B`)).toBe('0');
  });

  it('falls back to the primary preset when the monitor is unknown', async () => {
    const port = createZebarFake();
    const warn = vi.fn();
    await open(createStageLauncher({ port, bus: bus('bar'), log: { warn } }));
    expect(port.presets).toEqual([{ widget: 'stage', preset: 'default', packId: undefined }]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/monitor unknown/));
  });

  it('works without storage and stops listening after dispose', async () => {
    const port = portOn('A');
    const launcher = createStageLauncher({ port, bus: bus('bar') });
    launcher.dispose();
    await open(launcher);
    expect(port.widgets).toHaveLength(1);
  });
});

describe('stage window', () => {
  it('announces itself with its monitor on boot, and goodbye once on close or pagehide', async () => {
    const listener = bus('bar');
    const here = vi.fn();
    const gone = vi.fn();
    listener.on(STAGE_TOPICS.here, here);
    listener.on(STAGE_TOPICS.gone, gone);
    const target = new EventTarget();
    const port = createZebarFake();
    attachStageWindow({ bus: bus('stage'), port, monitor: 'A', target });
    await vi.advanceTimersByTimeAsync(0);
    expect(here).toHaveBeenCalledWith({ monitor: 'A' }, expect.anything());
    listener.emit(STAGE_TOPICS.ping, { monitor: 'B' });
    await vi.advanceTimersByTimeAsync(0);
    expect(here).toHaveBeenCalledTimes(1);
    listener.emit(STAGE_TOPICS.close, { monitor: 'A' });
    await vi.advanceTimersByTimeAsync(0);
    target.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(port.closed).toBe(1);
  });

  it('reads the monitor of a message', () => {
    expect(stageMonitor({ monitor: 'A' })).toBe('A');
    expect(stageMonitor({ monitor: null })).toBeNull();
    expect(stageMonitor({ monitor: 1 })).toBeUndefined();
    expect(stageMonitor(null)).toBeUndefined();
  });
});
