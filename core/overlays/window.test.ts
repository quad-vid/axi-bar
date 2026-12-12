import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBus, type Bus } from '../bus/bus';
import { createChannelHub, type ChannelHub } from '../bus/channel.fake';
import { createZebarFake, type ZebarFake } from '../runtime/zebar.fake';
import { OVERLAY_TOPICS, type OverlayKind, type OverlayShow } from './protocol';
import { bootOverlayWindow } from './window';

const log = {
  info: vi.fn<(m: string) => void>(),
  warn: vi.fn<(m: string) => void>(),
  error: vi.fn<(m: string) => void>(),
};

type Render = (show: OverlayShow, target: HTMLElement) => void | Promise<void>;

let hub: ChannelHub;
let buses: Bus[];
let disposers: (() => void)[];
/** The bar controller's side of the bus. */
let controller: Bus;
let seen: { topic: string; data: unknown }[];
let zebar: ZebarFake;
let render: ReturnType<typeof vi.fn<Render>>;

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  hub = createChannelHub();
  buses = [];
  disposers = [];
  seen = [];
  Object.values(log).forEach((f) => {
    f.mockClear();
  });
  zebar = createZebarFake();
  render = vi.fn<Render>();
  controller = createBus({ from: 'controller', channelFactory: hub.factory, log });
  buses.push(controller);
  for (const topic of Object.values(OVERLAY_TOPICS)) {
    controller.on(topic, (data) => seen.push({ topic, data }));
  }
});

afterEach(() => {
  disposers.forEach((d) => {
    d();
  });
  buses.forEach((b) => {
    b.close();
  });
  vi.useRealTimers();
  document.body.innerHTML = '';
});

async function boot(
  kind: OverlayKind,
  options: Partial<Parameters<typeof bootOverlayWindow>[0]> = {},
): Promise<() => void> {
  const bus = createBus({ from: `win-${kind}`, channelFactory: hub.factory, log });
  buses.push(bus);
  const dispose = await bootOverlayWindow({
    kind,
    doc: document,
    port: zebar,
    bus,
    log,
    render,
    windowId: () => 'win-1',
    ...options,
  });
  disposers.push(dispose);
  await flush();
  return dispose;
}

const topicsSeen = (topic: string): unknown[] =>
  seen.filter((m) => m.topic === topic).map((m) => m.data);

async function send(topic: string, data: unknown): Promise<void> {
  controller.emit(topic, data);
  await flush();
}
const show = (extra: Partial<OverlayShow> = {}): Promise<void> =>
  send(OVERLAY_TOPICS.show, { instance: 'win-1', ...extra });

function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}
function pointerDown(target: Element): void {
  target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
}

describe.each<OverlayKind>(['panel', 'sidebar'])('%s window: handshake and rendering', (kind) => {
  const attrName = kind === 'panel' ? 'data-axi-panel' : 'data-axi-sidebar';
  const attr = `[${attrName}]`;

  it('posts hello with its own windowId as the instance', async () => {
    await boot(kind);
    expect(topicsSeen(OVERLAY_TOPICS.hello)).toEqual([{ kind, instance: 'win-1' }]);
  });

  it('generates a windowId when none is injected (non-empty, differs between windows)', async () => {
    await boot(kind, { windowId: undefined });
    await boot(kind, { windowId: undefined });
    const hellos = topicsSeen(OVERLAY_TOPICS.hello) as { kind: string; instance: string }[];
    expect(hellos).toHaveLength(2);
    expect(hellos[0]!.instance).not.toBe('');
    expect(hellos[0]!.instance).not.toBe(hellos[1]!.instance);
  });

  it('renders on a show for its windowId, into the root it creates when missing', async () => {
    await boot(kind);
    expect(render).not.toHaveBeenCalled();
    await show({ moduleId: 'quota', payload: { x: 1 }, sectionId: 'quota' });
    expect(render).toHaveBeenCalledTimes(1);
    const [received, target] = render.mock.calls[0]!;
    expect(received).toEqual({
      instance: 'win-1',
      moduleId: 'quota',
      payload: { x: 1 },
      sectionId: 'quota',
    });
    expect(document.querySelectorAll(attr)).toHaveLength(1);
    expect(target).toBe(document.querySelector(attr));
  });

  it('reuses a root already present in the page', async () => {
    document.body.innerHTML = `<div id="app"></div><div ${attrName} id="mine"></div>`;
    await boot(kind);
    await show();
    expect(document.querySelectorAll(attr)).toHaveLength(1);
    expect(render.mock.calls[0]![1]).toBe(document.querySelector('#mine'));
  });

  it('ignores a show for another instance', async () => {
    await boot(kind);
    await send(OVERLAY_TOPICS.show, { instance: 'win-2', moduleId: 'quota' });
    expect(render).not.toHaveBeenCalled();
  });

  it('ignores a malformed show', async () => {
    await boot(kind);
    await send(OVERLAY_TOPICS.show, { moduleId: 'quota' });
    await send(OVERLAY_TOPICS.show, null);
    expect(render).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('a later show renders again into the same root (section scroll)', async () => {
    await boot(kind);
    await show({ sectionId: 's1' });
    await show({ sectionId: 's2' });
    expect(render).toHaveBeenCalledTimes(2);
    expect(render.mock.calls[1]![0]).toEqual({ instance: 'win-1', sectionId: 's2' });
    expect(render.mock.calls[1]![1]).toBe(render.mock.calls[0]![1]);
    expect(document.querySelectorAll(attr)).toHaveLength(1);
  });

  it('a sync throw or async rejection in render is logged, not fatal', async () => {
    render.mockImplementationOnce(() => {
      throw new Error('sync boom');
    });
    render.mockImplementationOnce(() => Promise.reject(new Error('async boom')));
    await boot(kind);
    await show();
    await show();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('sync boom'));
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('async boom'));
    expect(zebar.closed).toBe(0);
    await show();
    expect(render).toHaveBeenCalledTimes(3);
  });
});

describe.each<OverlayKind>(['panel', 'sidebar'])('%s window: closing', (kind) => {
  const closeTopic = kind === 'panel' ? OVERLAY_TOPICS.panelClose : OVERLAY_TOPICS.sidebarClose;
  const otherCloseTopic =
    kind === 'panel' ? OVERLAY_TOPICS.sidebarClose : OVERLAY_TOPICS.panelClose;

  it(`closes on ${closeTopic}: emits closed before closeSelf, closeSelf once`, async () => {
    await boot(kind);
    await show();
    // Bus delivery is async, so check what was already posted when closeSelf runs.
    const postedAtClose: unknown[] = [];
    const closeSelf = vi.spyOn(zebar, 'closeSelf').mockImplementation(() => {
      postedAtClose.push(...hub.posted);
      return Promise.resolve();
    });
    await send(closeTopic, {});
    await send(closeTopic, {});
    expect(closeSelf).toHaveBeenCalledTimes(1);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toEqual([{ kind, instance: 'win-1' }]);
    expect(postedAtClose).toContainEqual(
      expect.objectContaining({ topic: OVERLAY_TOPICS.closed }) as unknown,
    );
  });

  it(`ignores ${otherCloseTopic}`, async () => {
    await boot(kind);
    await show();
    await send(otherCloseTopic, {});
    expect(zebar.closed).toBe(0);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toEqual([]);
  });

  it('pagehide emits closed once, even if fired twice', async () => {
    await boot(kind);
    await show();
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toEqual([{ kind, instance: 'win-1' }]);
  });

  it('pagehide after an explicit close does not emit closed again', async () => {
    await boot(kind);
    await show();
    await send(closeTopic, {});
    window.dispatchEvent(new Event('pagehide'));
    await flush();
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toHaveLength(1);
    expect(zebar.closed).toBe(1);
  });

  it('closes an orphan window when no show arrives within 3 s, with a warning', async () => {
    await boot(kind);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(zebar.closed).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining(kind));
    expect(zebar.closed).toBe(1);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toEqual([{ kind, instance: 'win-1' }]);
  });

  it('a show within 3 s cancels the orphan timeout', async () => {
    await boot(kind);
    await vi.advanceTimersByTimeAsync(2_000);
    await show();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(zebar.closed).toBe(0);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('a show for another instance does not cancel the orphan timeout', async () => {
    await boot(kind);
    await send(OVERLAY_TOPICS.show, { instance: 'win-2' });
    await vi.advanceTimersByTimeAsync(3_000);
    await flush();
    expect(zebar.closed).toBe(1);
  });

  it('honours injected timers for the orphan timeout', async () => {
    const scheduled: { fn: () => void; ms: number }[] = [];
    const timers = {
      now: () => 0,
      setTimeout: (fn: () => void, ms: number) => {
        scheduled.push({ fn, ms });
        return scheduled.length;
      },
      clearTimeout: () => undefined,
    };
    await boot(kind, { timers });
    const orphan = scheduled.find((t) => t.ms === 3_000);
    expect(orphan).toBeDefined();
    orphan!.fn();
    await flush();
    expect(zebar.closed).toBe(1);
  });

  it('the returned function detaches everything (no listeners, no orphan timeout)', async () => {
    const dispose = await boot(kind);
    dispose();
    press('Escape');
    await send(closeTopic, {});
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event('pagehide'));
    await flush();
    expect(zebar.closed).toBe(0);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toEqual([]);
  });
});

describe('panel window: lifecycle', () => {
  it('closes on Escape (closed emitted, closeSelf once)', async () => {
    await boot('panel');
    await show();
    press('Escape');
    press('Escape');
    await flush();
    expect(zebar.closed).toBe(1);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toEqual([{ kind: 'panel', instance: 'win-1' }]);
  });

  it('closes on a click outside the panel root, not inside it', async () => {
    await boot('panel');
    await show();
    const root = document.querySelector<HTMLElement>('[data-axi-panel]')!;
    const inside = document.createElement('button');
    root.append(inside);
    const outside = document.createElement('div');
    document.body.append(outside);
    pointerDown(inside);
    await flush();
    expect(zebar.closed).toBe(0);
    pointerDown(outside);
    await flush();
    expect(zebar.closed).toBe(1);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toHaveLength(1);
  });

  it('closes after 30 s unfocused', async () => {
    await boot('panel');
    await show();
    zebar.emitFocus(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(zebar.closed).toBe(0);
    zebar.emitFocus(false);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(zebar.closed).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(zebar.closed).toBe(1);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toHaveLength(1);
  });

  it('Escape followed by panel:close closes only once', async () => {
    await boot('panel');
    await show();
    press('Escape');
    await send(OVERLAY_TOPICS.panelClose, {});
    expect(zebar.closed).toBe(1);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toHaveLength(1);
  });
});

describe('sidebar window: no automatic dismissal', () => {
  it('ignores Escape, outside clicks and focus loss', async () => {
    await boot('sidebar');
    await show();
    press('Escape');
    const outside = document.createElement('div');
    document.body.append(outside);
    pointerDown(outside);
    zebar.emitFocus(false);
    await vi.advanceTimersByTimeAsync(120_000);
    await flush();
    expect(zebar.closed).toBe(0);
    expect(topicsSeen(OVERLAY_TOPICS.closed)).toEqual([]);
  });

  it('does not subscribe to focus changes', async () => {
    const onFocusChanged = vi.spyOn(zebar, 'onFocusChanged');
    await boot('sidebar');
    expect(onFocusChanged).not.toHaveBeenCalled();
  });
});

describe('settings window: renders exactly once', () => {
  it('renders on boot and ignores a later matching show', async () => {
    await boot('settings');
    expect(render).toHaveBeenCalledTimes(1);
    await show();
    await show({ sectionId: 's2' });
    expect(render).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('[data-axi-settings]')).toHaveLength(1);
  });
});
