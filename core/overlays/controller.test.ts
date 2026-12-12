import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBus, type Bus } from '../bus/bus';
import { createChannelHub, type ChannelHub } from '../bus/channel.fake';
import type { MonitorInfo, ZebarPort } from '../runtime/zebar';
import { createZebarFake, type ZebarFake } from '../runtime/zebar.fake';
import { createOverlayController, type OverlayController } from './controller';
import { popoverPlacement, settingsPlacement, sidebarPlacement } from './placement';
import { OVERLAY_TOPICS } from './protocol';

type Options = Parameters<typeof createOverlayController>[0];

const CHIP = { left: 900, right: 1000, bottom: 40 };
const log = {
  info: vi.fn<(m: string) => void>(),
  warn: vi.fn<(m: string) => void>(),
  error: vi.fn<(m: string) => void>(),
};

function monitor(name: string | null): MonitorInfo {
  return {
    name,
    position: { x: 0, y: 0 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1.25,
    workArea: { x: 0, y: 50, width: 1920, height: 1030 },
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

interface Bar {
  id: string;
  zebar: ZebarFake;
  bus: Bus;
  controller: OverlayController;
  monitor: MonitorInfo;
}

let hub: ChannelHub;
let clock: number;
let buses: Bus[];
let controllers: OverlayController[];
/** Everything seen on reserved topics by a passive third window, in delivery order. */
let seen: { topic: string; data: unknown }[];
/** A stand-in for an overlay window: posts hello/closed. */
let win: Bus;

function makeBar(id: string, monitorName: string, overrides: Partial<Options> = {}): Bar {
  const zebar = createZebarFake();
  const mon = monitor(monitorName);
  zebar.setMonitor(mon);
  const bus = createBus({ from: id, channelFactory: hub.factory, log });
  buses.push(bus);
  let n = 0;
  const controller = createOverlayController({
    barId: id,
    port: zebar,
    bus,
    log,
    chipRect: (moduleId) => (moduleId === 'ghost' ? null : CHIP),
    newInstance: () => `${id}-${String(++n)}`,
    now: () => clock,
    ...overrides,
  });
  controllers.push(controller);
  return { id, zebar, bus, controller, monitor: mon };
}

beforeEach(() => {
  hub = createChannelHub();
  clock = 10_000;
  buses = [];
  controllers = [];
  seen = [];
  Object.values(log).forEach((f) => {
    f.mockClear();
  });
  const observer = createBus({ from: 'observer', channelFactory: hub.factory, log });
  win = createBus({ from: 'overlay-win', channelFactory: hub.factory, log });
  buses.push(observer, win);
  for (const topic of Object.values(OVERLAY_TOPICS)) {
    observer.on(topic, (data) => seen.push({ topic, data }));
  }
});

afterEach(() => {
  controllers.forEach((c) => {
    c.dispose();
  });
  buses.forEach((b) => {
    b.close();
  });
});

const topicsSeen = (topic: string): unknown[] =>
  seen.filter((m) => m.topic === topic).map((m) => m.data);

async function hello(kind: 'panel' | 'sidebar', instance: string): Promise<void> {
  win.emit(OVERLAY_TOPICS.hello, { kind, instance });
  await flush();
}
async function closed(kind: 'panel' | 'sidebar', instance: string): Promise<void> {
  win.emit(OVERLAY_TOPICS.closed, { kind, instance });
  await flush();
}

describe('openPanel (popover)', () => {
  it('launches the panel widget at the popover placement and broadcasts opened', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota', { x: 1 });
    await flush();
    expect(a.zebar.widgets).toEqual([
      { name: 'panel', placement: popoverPlacement({ monitor: a.monitor, chip: CHIP }) },
    ]);
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toEqual([
      { kind: 'panel', owner: 'bar-a', monitor: 'DISPLAY1', instance: 'bar-a-1' },
    ]);
  });

  it('answers the hello of the launched window (its own windowId) with show + payload', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota', { x: 1 });
    await hello('panel', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([
      { instance: 'win-1', moduleId: 'quota', payload: { x: 1 } },
    ]);
  });

  it('only the launching bar answers the hello (one show, one adoption broadcast)', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    makeBar('bar-b', 'DISPLAY2');
    await a.controller.openPanel('quota', { x: 1 });
    await flush();
    await hello('panel', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toHaveLength(1);
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toHaveLength(2);
  });

  it('toggles: the same module while open asks the panel to close and launches nothing', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await a.controller.openPanel('quota');
    await flush();
    expect(a.zebar.widgets).toHaveLength(1);
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toHaveLength(1);
  });

  it('another module while open: panel:close first, then a new launch', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await a.controller.openPanel('power-net', 'p');
    await flush();
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['panel', 'panel']);
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'power-net' });
    const order = seen
      .map((m) => m.topic)
      .filter((t) => t === OVERLAY_TOPICS.panelClose || t === OVERLAY_TOPICS.opened);
    expect(order).toEqual([
      OVERLAY_TOPICS.opened,
      OVERLAY_TOPICS.panelClose,
      OVERLAY_TOPICS.opened,
    ]);
    await hello('panel', 'win-2');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([
      { instance: 'win-2', moduleId: 'power-net', payload: 'p' },
    ]);
  });

  it('can be reopened after the overlay reports closed', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await closed('panel', 'bar-a-1');
    expect(a.controller.current()).toBeNull();
    await a.controller.openPanel('quota');
    expect(a.zebar.widgets).toHaveLength(2);
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
  });

  it('a closed for an unknown instance is ignored', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await closed('panel', 'stale-7');
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
  });

  it('with no current monitor: warns, launches nothing, does not throw', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    a.zebar.setMonitor(null);
    await expect(a.controller.openPanel('quota')).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
    expect(a.zebar.widgets).toHaveLength(0);
    expect(a.controller.current()).toBeNull();
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toEqual([]);
  });

  it('a startWidget rejection logs an error, resets the state and does not throw', async () => {
    const zebar = createZebarFake();
    zebar.setMonitor(monitor('DISPLAY1'));
    const startWidget = vi
      .fn<ZebarPort['startWidget']>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(undefined);
    const port = {
      startWidget,
      currentMonitor: () => zebar.currentMonitor(),
    } satisfies Pick<ZebarPort, 'startWidget' | 'currentMonitor'>;
    const a = makeBar('bar-a', 'DISPLAY1', { port });
    await expect(a.controller.openPanel('quota')).resolves.toBeUndefined();
    await flush();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
    expect(a.controller.current()).toBeNull();
    await a.controller.openPanel('quota');
    expect(startWidget).toHaveBeenCalledTimes(2);
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
  });
});

describe('openPanel (sidebar mode and sidebar already open)', () => {
  it("mode 'sidebar' opens the sidebar scrolled to the module", async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota', undefined, 'sidebar');
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['sidebar']);
    await hello('sidebar', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([{ instance: 'win-1', sectionId: 'quota' }]);
  });

  it("mode 'sidebar' prefers the explicit sectionId", async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota', undefined, 'sidebar', 'quota-section');
    await hello('sidebar', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([
      { instance: 'win-1', sectionId: 'quota-section' },
    ]);
  });

  it('a popover request while the sidebar is open here scrolls it instead (never both)', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSidebar();
    await hello('sidebar', 'win-1');
    await a.controller.openPanel('quota', { x: 1 });
    await flush();
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['sidebar']);
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([
      { instance: 'win-1' },
      { instance: 'win-1', sectionId: 'quota' },
    ]);
    expect(a.controller.current()).toEqual({ kind: 'sidebar' });
  });

  it('a popover request while a sidebar is open on another monitor moves the sidebar here', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openSidebar();
    await flush();
    await b.controller.openPanel('quota', undefined, 'popover', 'sec');
    await flush();
    expect(b.zebar.widgets.map((w) => w.name)).toEqual(['sidebar']);
    expect(topicsSeen(OVERLAY_TOPICS.sidebarClose)).toHaveLength(1);
    await hello('sidebar', 'win-b');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([{ instance: 'win-b', sectionId: 'sec' }]);
  });
});

describe('openSidebar / toggleSidebar', () => {
  it('launches the sidebar widget at the sidebar placement', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { sidebarWidth: () => 480, barHeight: 44 });
    await a.controller.openSidebar('quota');
    expect(a.zebar.widgets).toEqual([
      {
        name: 'sidebar',
        placement: sidebarPlacement({ monitor: a.monitor, width: 480, barHeight: 44 }),
      },
    ]);
    expect(a.controller.current()).toEqual({ kind: 'sidebar' });
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toEqual([
      { kind: 'sidebar', owner: 'bar-a', monitor: 'DISPLAY1', instance: 'bar-a-1' },
    ]);
  });

  it('answers the sidebar hello with show + sectionId', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSidebar('quota');
    await hello('sidebar', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([{ instance: 'win-1', sectionId: 'quota' }]);
  });

  it('closes an open panel first, then launches the sidebar', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await a.controller.openSidebar();
    await flush();
    const order = seen
      .map((m) => m.topic)
      .filter((t) => t === OVERLAY_TOPICS.panelClose || t === OVERLAY_TOPICS.opened);
    expect(order).toEqual([
      OVERLAY_TOPICS.opened,
      OVERLAY_TOPICS.panelClose,
      OVERLAY_TOPICS.opened,
    ]);
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['panel', 'sidebar']);
  });

  it('already open on this monitor: emits show with the section, no new window', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSidebar('s1');
    await hello('sidebar', 'win-1');
    await a.controller.openSidebar('s2');
    await flush();
    expect(a.zebar.widgets).toHaveLength(1);
    expect(topicsSeen(OVERLAY_TOPICS.sidebarClose)).toEqual([]);
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([
      { instance: 'win-1', sectionId: 's1' },
      { instance: 'win-1', sectionId: 's2' },
    ]);
  });

  it('open on another monitor: asks it to close and launches here', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openSidebar();
    await flush();
    expect(b.controller.current()).toEqual({ kind: 'sidebar' });
    await b.controller.openSidebar('s1');
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.sidebarClose)).toHaveLength(1);
    expect(b.zebar.widgets.map((w) => w.name)).toEqual(['sidebar']);
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toEqual([
      { kind: 'sidebar', owner: 'bar-a', monitor: 'DISPLAY1', instance: 'bar-a-1' },
      { kind: 'sidebar', owner: 'bar-b', monitor: 'DISPLAY2', instance: 'bar-b-1' },
    ]);
  });

  it('after a hand-over, the old sidebar closing does not reset anyone', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openSidebar();
    await hello('sidebar', 'win-a');
    await b.controller.openSidebar();
    await hello('sidebar', 'win-b');
    await closed('sidebar', 'win-a');
    expect(a.controller.current()).toEqual({ kind: 'sidebar' });
    expect(b.controller.current()).toEqual({ kind: 'sidebar' });
    await closed('sidebar', 'win-b');
    expect(a.controller.current()).toBeNull();
    expect(b.controller.current()).toBeNull();
  });

  it('toggleSidebar opens when closed and asks to close when open', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.toggleSidebar();
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['sidebar']);
    await a.controller.toggleSidebar();
    await flush();
    expect(a.zebar.widgets).toHaveLength(1);
    expect(topicsSeen(OVERLAY_TOPICS.sidebarClose)).toHaveLength(1);
  });

  it('toggleSidebar closes a sidebar opened by another bar', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openSidebar();
    await flush();
    await b.controller.toggleSidebar();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.sidebarClose)).toHaveLength(1);
    expect(b.zebar.widgets).toHaveLength(0);
  });

  it('with no current monitor: warns and does nothing', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    a.zebar.setMonitor(null);
    await a.controller.openSidebar();
    expect(log.warn).toHaveBeenCalled();
    expect(a.zebar.widgets).toHaveLength(0);
    expect(a.controller.current()).toBeNull();
  });

  it('a startWidget rejection resets the sidebar state', async () => {
    const zebar = createZebarFake();
    zebar.setMonitor(monitor('DISPLAY1'));
    const port = {
      startWidget: () => Promise.reject(new Error('nope')),
      currentMonitor: () => zebar.currentMonitor(),
    } satisfies Pick<ZebarPort, 'startWidget' | 'currentMonitor'>;
    const a = makeBar('bar-a', 'DISPLAY1', { port });
    await expect(a.controller.openSidebar()).resolves.toBeUndefined();
    await flush();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('nope'));
    expect(a.controller.current()).toBeNull();
  });
});

describe('hello handshake (the window picks its own instance id)', () => {
  it('adopts the hello: rebinds the instance, re-broadcasts opened, then answers show', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota', { x: 1 });
    await hello('panel', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toEqual([
      { kind: 'panel', owner: 'bar-a', monitor: 'DISPLAY1', instance: 'bar-a-1' },
      { kind: 'panel', owner: 'bar-a', monitor: 'DISPLAY1', instance: 'win-1' },
    ]);
    const order = seen
      .map((m) => m.topic)
      .filter((t) => t === OVERLAY_TOPICS.opened || t === OVERLAY_TOPICS.show);
    expect(order).toEqual([OVERLAY_TOPICS.opened, OVERLAY_TOPICS.opened, OVERLAY_TOPICS.show]);
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
  });

  it('adopts a sidebar hello too, keeping its section', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSidebar('quota');
    await hello('sidebar', 'win-s');
    expect(topicsSeen(OVERLAY_TOPICS.opened).at(-1)).toEqual({
      kind: 'sidebar',
      owner: 'bar-a',
      monitor: 'DISPLAY1',
      instance: 'win-s',
    });
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([{ instance: 'win-s', sectionId: 'quota' }]);
  });

  it('does not fire onChange for the adoption (current() is unchanged)', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    const cb = vi.fn();
    a.controller.onChange(cb);
    await hello('panel', 'win-1');
    expect(cb).not.toHaveBeenCalled();
  });

  it('ignores a hello when no overlay is awaiting one', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await hello('panel', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([]);
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toEqual([]);
    expect(a.controller.current()).toBeNull();
  });

  it('ignores a hello of the other kind and keeps waiting for the right one', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await hello('sidebar', 'win-s');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([]);
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toHaveLength(1);
    await hello('panel', 'win-p');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([{ instance: 'win-p', moduleId: 'quota' }]);
  });

  it('ignores a second hello once the overlay is bound', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await hello('panel', 'win-1');
    await hello('panel', 'win-2');
    await hello('panel', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toHaveLength(1);
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toHaveLength(2);
    await closed('panel', 'win-2');
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
  });

  it('after adoption, closed matches the window id and not the old controller instance', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await hello('panel', 'win-1');
    await closed('panel', 'bar-a-1');
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
    await closed('panel', 'win-1');
    expect(a.controller.current()).toBeNull();
  });

  it('other bars track the rebound instance, so the window closed clears them too', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openSidebar();
    await flush();
    await hello('sidebar', 'win-s');
    // The stale controller id no longer matches anywhere.
    await closed('sidebar', 'bar-a-1');
    expect(b.controller.current()).toEqual({ kind: 'sidebar' });
    await closed('sidebar', 'win-s');
    expect(b.controller.current()).toBeNull();
    expect(a.controller.current()).toBeNull();
  });

  it('the toggle still works after adoption (module id is kept)', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await hello('panel', 'win-1');
    await a.controller.openPanel('quota');
    await flush();
    expect(a.zebar.widgets).toHaveLength(1);
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toHaveLength(1);
  });

  it('a section change before the hello is delivered with the hello', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSidebar('s1');
    await a.controller.openSidebar('s2');
    await hello('sidebar', 'win-s');
    expect(topicsSeen(OVERLAY_TOPICS.show).at(-1)).toEqual({ instance: 'win-s', sectionId: 's2' });
    expect(a.zebar.widgets).toHaveLength(1);
  });
});

describe('closePanel', () => {
  it('emits panel:close when a panel is open', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    a.controller.closePanel();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toHaveLength(1);
  });

  it('does nothing when no panel is open (a sidebar is not a panel)', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    a.controller.closePanel();
    await a.controller.openSidebar();
    a.controller.closePanel();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toEqual([]);
  });

  it('closes a panel opened by another bar', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openPanel('quota');
    await flush();
    b.controller.closePanel();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toHaveLength(1);
  });
});

describe('cross-bar state', () => {
  it('a panel opened on another bar is visible as current() and cleared by its closed', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openPanel('quota');
    await flush();
    expect(b.controller.current()).toEqual({ kind: 'panel' });
    await hello('panel', 'win-a');
    expect(b.controller.current()).toEqual({ kind: 'panel' });
    await closed('panel', 'win-a');
    expect(b.controller.current()).toBeNull();
    expect(a.controller.current()).toBeNull();
  });

  it('a new panel on bar B closes the panel open on bar A first', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openPanel('quota');
    await flush();
    await b.controller.openPanel('power-net');
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toHaveLength(1);
    expect(b.zebar.widgets.map((w) => w.name)).toEqual(['panel']);
  });

  it('ignores malformed overlay messages', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    win.emit(OVERLAY_TOPICS.opened, { kind: 'panel' });
    win.emit(OVERLAY_TOPICS.closed, 'nope');
    win.emit(OVERLAY_TOPICS.hello, null);
    await flush();
    expect(a.controller.current()).toBeNull();
    expect(log.error).not.toHaveBeenCalled();
  });
});

describe('onChange / dispose', () => {
  it('fires on every state transition until unsubscribed', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const cb = vi.fn();
    const off = a.controller.onChange(cb);
    await a.controller.openPanel('quota');
    expect(cb).toHaveBeenCalledTimes(1);
    await closed('panel', 'bar-a-1');
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    await a.controller.openPanel('quota');
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('fires when a remote bar opens an overlay', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    const cb = vi.fn();
    b.controller.onChange(cb);
    await a.controller.openSidebar();
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('dispose stops listening to the bus', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    a.controller.dispose();
    await hello('panel', 'win-1');
    await closed('panel', 'win-1');
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([]);
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toHaveLength(1);
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
  });
});

describe('attachDismiss', () => {
  let doc: Document;
  let detach: () => void;

  beforeEach(() => {
    doc = document.implementation.createHTMLDocument('bar');
    detach = () => undefined;
  });
  afterEach(() => {
    detach();
  });

  const press = (): void => {
    doc.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  };

  it('a pointerdown in the bar closes an open panel', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    detach = a.controller.attachDismiss(doc);
    await a.controller.openPanel('quota');
    press();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toHaveLength(1);
  });

  it('does nothing with no panel open, or with only the sidebar open', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    detach = a.controller.attachDismiss(doc);
    press();
    await a.controller.openSidebar();
    press();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toEqual([]);
  });

  it('the returned function detaches the listener', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    detach = a.controller.attachDismiss(doc);
    await a.controller.openPanel('quota');
    detach();
    press();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toEqual([]);
  });

  it('opening the same module within 400 ms of the dismiss stays closed (chip toggle)', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    detach = a.controller.attachDismiss(doc);
    await a.controller.openPanel('quota');
    press();
    await closed('panel', 'bar-a-1');
    clock += 399;
    await a.controller.openPanel('quota');
    await flush();
    expect(a.zebar.widgets).toHaveLength(1);
    expect(a.controller.current()).toBeNull();
  });

  it('opening the same module 400 ms or more after the dismiss launches again', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    detach = a.controller.attachDismiss(doc);
    await a.controller.openPanel('quota');
    press();
    await closed('panel', 'bar-a-1');
    clock += 400;
    await a.controller.openPanel('quota');
    expect(a.zebar.widgets).toHaveLength(2);
  });

  it('opening another module right after a dismiss still launches', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    detach = a.controller.attachDismiss(doc);
    await a.controller.openPanel('quota');
    press();
    await closed('panel', 'bar-a-1');
    clock += 50;
    await a.controller.openPanel('power-net');
    expect(a.zebar.widgets).toHaveLength(2);
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'power-net' });
  });
});

describe('axi:sidebar:toggle (GlazeWM shortcut)', () => {
  const toggle = async (data: unknown = {}): Promise<void> => {
    win.emit(OVERLAY_TOPICS.sidebarToggle, data);
    await flush();
  };

  it('with nothing open, only the bar on the focused monitor opens the sidebar', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => false });
    const b = makeBar('bar-b', 'DISPLAY2', { isFocusedMonitor: () => true });
    await toggle();
    expect(a.zebar.widgets).toHaveLength(0);
    expect(b.zebar.widgets).toEqual([
      { name: 'sidebar', placement: sidebarPlacement({ monitor: b.monitor }) },
    ]);
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toEqual([
      { kind: 'sidebar', owner: 'bar-b', monitor: 'DISPLAY2', instance: 'bar-b-1' },
    ]);
  });

  it('a bar without isFocusedMonitor counts as focused', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await toggle();
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['sidebar']);
  });

  it('asks isFocusedMonitor at message time, not at creation', async () => {
    let focused = false;
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => focused });
    await toggle();
    expect(a.zebar.widgets).toHaveLength(0);
    focused = true;
    await toggle();
    expect(a.zebar.widgets).toHaveLength(1);
  });

  it('with no focused bar nothing opens', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => false });
    const b = makeBar('bar-b', 'DISPLAY2', { isFocusedMonitor: () => false });
    await toggle();
    expect(a.zebar.widgets).toHaveLength(0);
    expect(b.zebar.widgets).toHaveLength(0);
  });

  it('with a sidebar open, exactly one close is emitted, by the owner', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => false });
    const b = makeBar('bar-b', 'DISPLAY2', { isFocusedMonitor: () => true });
    await a.controller.openSidebar();
    await flush();
    const closes: string[] = [];
    win.on(OVERLAY_TOPICS.sidebarClose, (_data, meta) => closes.push(meta.from));
    await toggle();
    expect(topicsSeen(OVERLAY_TOPICS.sidebarClose)).toHaveLength(1);
    expect(closes).toEqual(['bar-a']);
    expect(b.zebar.widgets).toHaveLength(0);
    expect(a.zebar.widgets).toHaveLength(1);
  });

  it('the owner closes even when it is also the focused bar (no duplicates)', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => true });
    makeBar('bar-b', 'DISPLAY2', { isFocusedMonitor: () => true });
    await a.controller.openSidebar();
    await flush();
    await toggle();
    expect(topicsSeen(OVERLAY_TOPICS.sidebarClose)).toHaveLength(1);
  });

  it('opens again after the sidebar window announced it closed', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => false });
    const b = makeBar('bar-b', 'DISPLAY2', { isFocusedMonitor: () => true });
    await a.controller.openSidebar();
    await flush();
    await toggle();
    await closed('sidebar', 'bar-a-1');
    await toggle();
    expect(b.zebar.widgets.map((w) => w.name)).toEqual(['sidebar']);
    expect(a.zebar.widgets).toHaveLength(1);
  });

  it('with only a panel open, closes it and opens the sidebar on the focused bar', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => false });
    const b = makeBar('bar-b', 'DISPLAY2', { isFocusedMonitor: () => true });
    await a.controller.openPanel('quota');
    await flush();
    await toggle();
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toHaveLength(1);
    expect(b.zebar.widgets.map((w) => w.name)).toEqual(['sidebar']);
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['panel']);
  });

  it.each([[null], [[]], ['toggle']])('ignores a malformed message (%j)', async (data) => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await toggle(data);
    expect(a.zebar.widgets).toHaveLength(0);
  });

  it('a disposed controller no longer reacts', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    a.controller.dispose();
    await toggle();
    expect(a.zebar.widgets).toHaveLength(0);
  });
});

describe('openSettings (M3-5a)', () => {
  const helloKind = async (kind: 'panel' | 'sidebar' | 'settings', instance: string) => {
    win.emit(OVERLAY_TOPICS.hello, { kind, instance });
    await flush();
  };
  const closedKind = async (kind: 'panel' | 'sidebar' | 'settings', instance: string) => {
    win.emit(OVERLAY_TOPICS.closed, { kind, instance });
    await flush();
  };
  const order = (...topics: string[]): string[] =>
    seen.map((m) => m.topic).filter((t) => topics.includes(t));

  it('launches the settings widget at the settings placement and broadcasts opened', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSettings();
    await flush();
    expect(a.zebar.widgets).toEqual([
      { name: 'settings', placement: settingsPlacement(a.monitor) },
    ]);
    expect(a.controller.current()).toEqual({ kind: 'settings' });
    expect(topicsSeen(OVERLAY_TOPICS.opened)).toEqual([
      { kind: 'settings', owner: 'bar-a', monitor: 'DISPLAY1', instance: 'bar-a-1' },
    ]);
  });

  it('adopts the hello of the settings window and answers show with just the instance', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSettings();
    await helloKind('settings', 'win-s');
    expect(topicsSeen(OVERLAY_TOPICS.opened).at(-1)).toEqual({
      kind: 'settings',
      owner: 'bar-a',
      monitor: 'DISPLAY1',
      instance: 'win-s',
    });
    expect(topicsSeen(OVERLAY_TOPICS.show)).toEqual([{ instance: 'win-s' }]);
  });

  it('is a no-op while settings is open (no toggle, no second window)', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSettings();
    await helloKind('settings', 'win-s');
    await a.controller.openSettings();
    await flush();
    expect(a.zebar.widgets).toHaveLength(1);
    expect(topicsSeen(OVERLAY_TOPICS.settingsClose)).toEqual([]);
    expect(topicsSeen(OVERLAY_TOPICS.show)).toHaveLength(1);
    expect(a.controller.current()).toEqual({ kind: 'settings' });
  });

  it('is a no-op when settings was opened by another bar', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const b = makeBar('bar-b', 'DISPLAY2');
    await a.controller.openSettings();
    await flush();
    expect(b.controller.current()).toEqual({ kind: 'settings' });
    await b.controller.openSettings();
    await flush();
    expect(b.zebar.widgets).toHaveLength(0);
    expect(topicsSeen(OVERLAY_TOPICS.settingsClose)).toEqual([]);
  });

  it('can be reopened after the window reports closed', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSettings();
    await helloKind('settings', 'win-s');
    await closedKind('settings', 'win-s');
    expect(a.controller.current()).toBeNull();
    await a.controller.openSettings();
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['settings', 'settings']);
  });

  it('closes an open panel first, then launches settings', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openPanel('quota');
    await a.controller.openSettings();
    await flush();
    expect(order(OVERLAY_TOPICS.panelClose, OVERLAY_TOPICS.opened)).toEqual([
      OVERLAY_TOPICS.opened,
      OVERLAY_TOPICS.panelClose,
      OVERLAY_TOPICS.opened,
    ]);
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['panel', 'settings']);
  });

  it('opening a panel while settings is open asks settings to close, then launches the panel', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSettings();
    await helloKind('settings', 'win-s');
    await a.controller.openPanel('quota');
    await flush();
    expect(order(OVERLAY_TOPICS.settingsClose, OVERLAY_TOPICS.opened).slice(-2)).toEqual([
      OVERLAY_TOPICS.settingsClose,
      OVERLAY_TOPICS.opened,
    ]);
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['settings', 'panel']);
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
    // The settings window then reports closed: it must not clear the panel.
    await closedKind('settings', 'win-s');
    expect(a.controller.current()).toEqual({ kind: 'panel', moduleId: 'quota' });
  });

  it('the sidebar may stay open: settings does not close it', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSidebar();
    await a.controller.openSettings();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.sidebarClose)).toEqual([]);
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toEqual([]);
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['sidebar', 'settings']);
  });

  it('opening the sidebar while settings is open does not close settings', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await a.controller.openSettings();
    await helloKind('settings', 'win-s');
    await a.controller.openSidebar();
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.settingsClose)).toEqual([]);
    expect(a.zebar.widgets.map((w) => w.name)).toEqual(['settings', 'sidebar']);
  });

  it('a pointerdown in the bar (attachDismiss) does not close settings', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    const doc = document.implementation.createHTMLDocument('bar');
    const detach = a.controller.attachDismiss(doc);
    await a.controller.openSettings();
    await helloKind('settings', 'win-s');
    doc.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await flush();
    detach();
    expect(topicsSeen(OVERLAY_TOPICS.settingsClose)).toEqual([]);
    expect(topicsSeen(OVERLAY_TOPICS.panelClose)).toEqual([]);
  });

  it('with no current monitor: warns and launches nothing', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    a.zebar.setMonitor(null);
    await expect(a.controller.openSettings()).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
    expect(a.zebar.widgets).toHaveLength(0);
    expect(a.controller.current()).toBeNull();
  });

  it('a startWidget rejection logs an error and resets the state', async () => {
    const zebar = createZebarFake();
    zebar.setMonitor(monitor('DISPLAY1'));
    const port = {
      startWidget: () => Promise.reject(new Error('nope')),
      currentMonitor: () => zebar.currentMonitor(),
    } satisfies Pick<ZebarPort, 'startWidget' | 'currentMonitor'>;
    const a = makeBar('bar-a', 'DISPLAY1', { port });
    await expect(a.controller.openSettings()).resolves.toBeUndefined();
    await flush();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('nope'));
    expect(a.controller.current()).toBeNull();
  });
});

describe('axi:settings:open (sidebar footer)', () => {
  const ask = async (): Promise<void> => {
    win.emit(OVERLAY_TOPICS.settingsOpen, {});
    await flush();
  };
  const settingsLaunches = (bar: Bar): number =>
    bar.zebar.widgets.filter((w) => w.name === 'settings').length;

  it('the bar that owns the open sidebar opens settings, not the focused one', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => false });
    const b = makeBar('bar-b', 'DISPLAY2', { isFocusedMonitor: () => true });
    await a.controller.openSidebar();
    await flush();
    await ask();
    expect(settingsLaunches(a)).toBe(1);
    expect(settingsLaunches(b)).toBe(0);
    expect(a.zebar.widgets.at(-1)).toEqual({
      name: 'settings',
      placement: settingsPlacement(a.monitor),
    });
  });

  it('with no sidebar open, the focused monitor bar opens it', async () => {
    const a = makeBar('bar-a', 'DISPLAY1', { isFocusedMonitor: () => false });
    const b = makeBar('bar-b', 'DISPLAY2', { isFocusedMonitor: () => true });
    await ask();
    expect(settingsLaunches(a)).toBe(0);
    expect(settingsLaunches(b)).toBe(1);
  });

  it('a second request while settings is open launches nothing', async () => {
    const a = makeBar('bar-a', 'DISPLAY1');
    await ask();
    await ask();
    expect(settingsLaunches(a)).toBe(1);
  });
});
