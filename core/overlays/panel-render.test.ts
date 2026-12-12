import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createProviders } from '../runtime/providers';
import { createScheduler, type Scheduler } from '../runtime/scheduler';
import { createShell } from '../runtime/shell';
import { writable } from '../runtime/store';
import { createZebarFake } from '../runtime/zebar.fake';
import type { RegistryEntry } from '../registry/registry';
import { powerNet } from '../sdk/manifest.fixtures';
import type { PanelContext } from '../sdk/types';
import { createModuleContext, type ContextHandle } from '../slots/context';
import { createPanelRenderer, type PanelOverlays, type PanelRenderer } from './panel-render';

type MountPanel = (
  el: HTMLElement,
  ctx: PanelContext,
) => void | (() => void) | Promise<void | (() => void)>;

const entry: RegistryEntry = {
  id: 'power-net',
  status: 'resolved',
  baseUrl: '../modules/power-net/',
  manifest: powerNet,
};

const log = {
  warn: vi.fn<(m: string) => void>(),
  error: vi.fn<(m: string) => void>(),
};
const close = vi.fn<() => void>();

let scheduler: Scheduler;
let mountPanel: ReturnType<typeof vi.fn<MountPanel>>;
let handles: { dispose: ReturnType<typeof vi.fn<() => void>> }[];
let overlays: PanelOverlays | undefined;
let importPanel: ReturnType<typeof vi.fn<(url: string) => Promise<unknown>>>;
let renderer: PanelRenderer;
let target: HTMLElement;

function build(over: { entry?: RegistryEntry | undefined; createFails?: boolean } = {}) {
  const fake = createZebarFake();
  return createPanelRenderer({
    loadEntry: () => Promise.resolve('entry' in over ? over.entry : entry),
    importPanel,
    createContext: (e, o): ContextHandle => {
      if (over.createFails) throw new Error('no ctx');
      overlays = o;
      const real = createModuleContext({
        entry: e,
        where: 'panel',
        providers: createProviders(fake),
        shell: createShell(fake),
        scheduler,
        visible: writable(true),
        log: { info: vi.fn<(m: string) => void>(), warn: log.warn, error: log.error },
        overlays: o,
      });
      const dispose = vi.fn<() => void>(() => {
        real.dispose();
      });
      handles.push({ dispose });
      return { ...real, dispose };
    },
    close,
    log,
  });
}

const ctxOf = (call: number): PanelContext => {
  const ctx = mountPanel.mock.calls[call]?.[1];
  if (!ctx) throw new Error(`no mount call ${String(call)}`);
  return ctx;
};

beforeEach(() => {
  document.body.replaceChildren();
  target = document.createElement('div');
  document.body.append(target);
  log.warn.mockReset();
  log.error.mockReset();
  close.mockReset();
  handles = [];
  overlays = undefined;
  scheduler = createScheduler({ visible: writable(true) });
  mountPanel = vi.fn<MountPanel>((el) => {
    el.textContent = 'panel';
  });
  importPanel = vi.fn<(url: string) => Promise<unknown>>(() => Promise.resolve({ mountPanel }));
  renderer = build();
});

describe('createPanelRenderer', () => {
  it('mounts into a 360 px island with a full panel ctx', async () => {
    await renderer.render({ instance: 'i', moduleId: 'power-net', payload: { x: 1 } }, target);
    expect(importPanel).toHaveBeenCalledWith('../modules/power-net/panel.js');
    const island = target.querySelector<HTMLElement>('.axi-island');
    expect(island?.style.width).toBe('360px');
    expect(island?.textContent).toBe('panel');
    const ctx = ctxOf(0);
    expect(ctx.where).toBe('panel');
    expect(ctx.payload).toEqual({ x: 1 });
    expect(ctx.module.id).toBe('power-net');
    expect(typeof ctx.providers.get('battery').subscribe).toBe('function');
    expect(ctx.settings.get()).toMatchObject({ showPercent: true });
  });

  it('ctx.close() and ctx.closePanel() close this panel', async () => {
    await renderer.render({ instance: 'i', moduleId: 'power-net' }, target);
    ctxOf(0).close();
    expect(close).toHaveBeenCalledTimes(1);
    ctxOf(0).closePanel();
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('openPanel and openSidebar only warn', async () => {
    await renderer.render({ instance: 'i', moduleId: 'power-net' }, target);
    ctxOf(0).openPanel();
    ctxOf(0).openSidebar();
    await Promise.resolve();
    expect(log.warn).toHaveBeenCalledWith(
      '[power-net] ctx.openPanel is not available in the panel',
    );
    expect(log.warn).toHaveBeenCalledWith(
      '[power-net] ctx.openSidebar is not available in the panel',
    );
    expect(close).not.toHaveBeenCalled();
    expect(overlays).toBeDefined();
  });

  it('a new show calls the previous cleanup and disposes the previous ctx first', async () => {
    const order: string[] = [];
    const cleanup = vi.fn<() => void>(() => {
      order.push('cleanup');
    });
    mountPanel.mockImplementationOnce(() => cleanup);
    await renderer.render({ instance: 'i', moduleId: 'power-net', payload: 1 }, target);
    handles[0]?.dispose.mockImplementation(() => {
      order.push('dispose');
    });
    await renderer.render({ instance: 'i', moduleId: 'power-net', payload: 2 }, target);
    expect(order).toEqual(['cleanup', 'dispose']);
    expect(handles).toHaveLength(2);
    expect(handles[1]?.dispose).not.toHaveBeenCalled();
    expect(ctxOf(1).payload).toBe(2);
    expect(target.querySelectorAll('.axi-island')).toHaveLength(1);
  });

  it('accepts an async mountPanel that returns a cleanup', async () => {
    const cleanup = vi.fn<() => void>();
    mountPanel.mockImplementationOnce(() => Promise.resolve(cleanup));
    await renderer.render({ instance: 'i', moduleId: 'power-net' }, target);
    renderer.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(handles[0]?.dispose).toHaveBeenCalledTimes(1);
    renderer.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('a throwing cleanup is logged and the ctx is still disposed', async () => {
    mountPanel.mockImplementationOnce(() => () => {
      throw new Error('nope');
    });
    await renderer.render({ instance: 'i', moduleId: 'power-net' }, target);
    renderer.dispose();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('cleanup threw: nope'));
    expect(handles[0]?.dispose).toHaveBeenCalledTimes(1);
  });

  it('releases timers made through the ctx', async () => {
    const canceller = vi.fn<() => void>();
    vi.spyOn(scheduler, 'schedule').mockReturnValue(canceller);
    mountPanel.mockImplementationOnce((_el, ctx) => {
      ctx.schedule(5000, () => undefined);
    });
    await renderer.render({ instance: 'i', moduleId: 'power-net' }, target);
    renderer.dispose();
    expect(canceller).toHaveBeenCalledTimes(1);
  });

  it('a mountPanel that throws disposes its ctx and rejects', async () => {
    mountPanel.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await expect(renderer.render({ instance: 'i', moduleId: 'power-net' }, target)).rejects.toThrow(
      'boom',
    );
    expect(handles[0]?.dispose).toHaveBeenCalledTimes(1);
  });

  it('rejects without a ctx when building it fails', async () => {
    renderer = build({ createFails: true });
    await expect(renderer.render({ instance: 'i', moduleId: 'power-net' }, target)).rejects.toThrow(
      'no ctx',
    );
    expect(mountPanel).not.toHaveBeenCalled();
  });

  it('rejects a show without moduleId, an unknown module and a file without mountPanel', async () => {
    await expect(renderer.render({ instance: 'i' }, target)).rejects.toThrow('without moduleId');
    renderer = build({ entry: undefined });
    await expect(renderer.render({ instance: 'i', moduleId: 'ghost' }, target)).rejects.toThrow(
      'has no panel',
    );
    renderer = build();
    importPanel.mockResolvedValueOnce({});
    await expect(renderer.render({ instance: 'i', moduleId: 'power-net' }, target)).rejects.toThrow(
      'must export mountPanel',
    );
    expect(handles).toHaveLength(0);
  });

  it('a stale render (newer show while loading) disposes its ctx and never mounts', async () => {
    let release: (value: unknown) => void = () => undefined;
    importPanel.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const first = renderer.render({ instance: 'i', moduleId: 'power-net', payload: 1 }, target);
    await Promise.resolve();
    await Promise.resolve();
    const second = renderer.render({ instance: 'i', moduleId: 'power-net', payload: 2 }, target);
    release({ mountPanel });
    await Promise.all([first, second]);
    expect(mountPanel).toHaveBeenCalledTimes(1);
    expect(ctxOf(0).payload).toBe(2);
    expect(handles).toHaveLength(2);
    expect(handles[0]?.dispose).toHaveBeenCalledTimes(1);
    expect(handles[1]?.dispose).not.toHaveBeenCalled();
  });
});
