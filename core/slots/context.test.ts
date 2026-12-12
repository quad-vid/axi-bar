import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBus, type Bus } from '../bus/bus';
import { createChannelHub } from '../bus/channel.fake';
import { createProviders } from '../runtime/providers';
import { createScheduler, type Scheduler } from '../runtime/scheduler';
import { createShell } from '../runtime/shell';
import { writable } from '../runtime/store';
import { createZebarFake, type ZebarFake } from '../runtime/zebar.fake';
import { powerNet, quota } from '../sdk/manifest.fixtures';
import type { Manifest } from '../sdk/types';
import type { RegistryEntry } from '../registry/registry';
import {
  createModuleContext,
  createSettingsStore,
  defaultsFromSchema,
  type ContextDeps,
  type ContextHandle,
} from './context';

let fake: ZebarFake;
let scheduler: Scheduler;
const runWorkspaceFocus = vi.fn<(command: string) => Promise<void>>();
const workspaceModule: Manifest = { ...powerNet, permissions: { providers: ['glazewm'] } };
const log = {
  info: vi.fn<(m: string) => void>(),
  warn: vi.fn<(m: string) => void>(),
  error: vi.fn<(m: string) => void>(),
};

beforeEach(() => {
  vi.useFakeTimers();
  fake = createZebarFake();
  scheduler = createScheduler({ visible: writable(true) });
  runWorkspaceFocus.mockReset().mockResolvedValue(undefined);
  Object.values(log).forEach((f) => {
    f.mockClear();
  });
});

afterEach(() => {
  scheduler.dispose();
  vi.useRealTimers();
});

function make(
  manifest: Manifest = powerNet,
  bus?: Bus,
  overlays?: ContextDeps['overlays'],
): ContextHandle {
  const entry: RegistryEntry = {
    id: manifest.id,
    manifest,
    status: 'resolved',
    baseUrl: `../modules/${manifest.id}/`,
  };
  const providers = { ...createProviders(fake), runWorkspaceFocus };
  return createModuleContext({
    entry,
    providers,
    shell: createShell(fake),
    scheduler,
    visible: writable(true),
    log,
    ...(bus ? { bus } : {}),
    ...(overlays ? { overlays } : {}),
  });
}

describe('defaultsFromSchema / settings store', () => {
  it('builds defaults from the schema, recursing into groups', () => {
    expect(defaultsFromSchema(quota.settings)).toMatchObject({
      baseUrl: 'http://127.0.0.1:8317',
      refreshSeconds: 120,
      hidden: [],
      notify: { quotaCritical: true, degraded: false },
    });
    expect(defaultsFromSchema(undefined)).toEqual({});
  });

  it('get returns a copy; set notifies listeners until unsubscribed', () => {
    const store = createSettingsStore(powerNet);
    const seen: unknown[] = [];
    const off = store.onChange((v) => seen.push(v));
    const first = store.get<{ lowThreshold: number }>();
    first.lowThreshold = 99;
    expect(store.get<{ lowThreshold: number }>().lowThreshold).toBe(20);
    store.set({ lowThreshold: 15 });
    expect(seen).toEqual([{ lowThreshold: 15 }]);
    off();
    store.set({ lowThreshold: 16 });
    expect(seen).toHaveLength(1);
  });
});

describe('createModuleContext', () => {
  it('exposes module identity, where and apiVersion', () => {
    const { ctx } = make();
    expect(ctx.apiVersion).toBe(1);
    expect(ctx.where).toBe('bar');
    expect(ctx.module).toEqual({
      id: 'power-net',
      version: '1.0.0',
      dir: '../modules/power-net/',
    });
  });

  it('settings.get returns manifest defaults and onChange fires on updates', () => {
    const handle = make();
    expect(handle.ctx.settings.get<{ showPercent: boolean }>().showPercent).toBe(true);
    const cb = vi.fn();
    handle.ctx.settings.onChange(cb);
    handle.settings.set({ showPercent: false });
    expect(cb).toHaveBeenCalledWith({ showPercent: false });
  });

  it('providers.get only allows names listed in permissions.providers', () => {
    const { ctx } = make();
    expect(() => ctx.providers.get('cpu')).toThrow(/power-net.*"cpu".*permissions\.providers/s);
    const store = ctx.providers.get('battery');
    const values: unknown[] = [];
    const off = store.subscribe((v) => values.push(v));
    fake.providers[0]?.emitOutput({ chargePercent: 80 });
    expect(values).toEqual([null, { chargePercent: 80 }]);
    off();
  });

  it('a module without permissions.providers cannot read any provider', () => {
    const { ctx } = make(quota);
    expect(() => ctx.providers.get('battery')).toThrow(/not declared/);
  });

  it.each([
    'focus --workspace 1',
    "focus --workspace 'Web Apps'",
    'wm-toggle-pause',
    'wm-disable-binding-mode --name pass',
    "wm-disable-binding-mode --name 'Pass Through'",
  ])('forwards the permitted GlazeWM command unchanged: %s', async (command) => {
    const { ctx } = make(workspaceModule);
    await expect(ctx.glazewm(command)).resolves.toBeUndefined();
    expect(runWorkspaceFocus.mock.calls).toEqual([[command]]);
  });

  it.each([
    ['non-focus command', 'move --workspace 1'],
    ['non-workspace focus', 'focus --direction left'],
    ['semicolon chain', 'focus --workspace 1; focus --workspace 2'],
    ['logical chain', 'focus --workspace 1 && focus --workspace 2'],
    ['imperative suffix', 'focus --workspace 1 focus --workspace 2'],
    ['quoted separator', "focus --workspace 'Web; Apps'"],
    ['extra argument', 'focus --workspace Web Apps'],
    ['duplicate option', 'focus --workspace 1 --workspace 2'],
    ['option as name', 'focus --workspace --next-workspace'],
    ['option-like quoted word', "focus --workspace 'Web --next-workspace'"],
    ['missing name', 'focus --workspace'],
    ['empty name', "focus --workspace ''"],
    ['unclosed quote', "focus --workspace 'Web Apps"],
    ['concatenated quotes', "focus --workspace 'Web''Apps'"],
    ['backslash escape', String.raw`focus --workspace 'Web\'s Apps'`],
    ['tab', 'focus\t--workspace 1'],
    ['trailing newline', 'focus --workspace 1\n'],
    ['carriage return', 'focus --workspace 1\r'],
    ['NUL', "focus --workspace 'Web\0Apps'"],
    ['DEL', "focus --workspace 'Web\x7fApps'"],
    ['Unicode format control', "focus --workspace 'Web\u202eApps'"],
    ['Unicode line separator', 'focus --workspace 1\u2028'],
    ['enabling a binding mode', 'wm-enable-binding-mode --name pass'],
    ['other wm command', 'wm-exit'],
    ['pause with argument', 'wm-toggle-pause now'],
    ['pause chain', 'wm-toggle-pause; wm-exit'],
    ['leave mode without name', 'wm-disable-binding-mode --name'],
    ['leave mode with option as name', 'wm-disable-binding-mode --name --x'],
    ['leave mode chain', 'wm-disable-binding-mode --name pass && wm-exit'],
  ])('rejects %s without calling the runtime', async (_label, command) => {
    const { ctx } = make(workspaceModule);
    await expect(ctx.glazewm(command)).rejects.toThrow(/workspace focus/i);
    expect(runWorkspaceFocus).not.toHaveBeenCalled();
    expect(fake.providers).toHaveLength(0);
    expect(fake.calls).toHaveLength(0);
  });

  it('rejects workspace focus without the GlazeWM provider permission before calling the runtime', async () => {
    const { ctx } = make();
    for (const command of ['focus --workspace 1', 'move --workspace 1']) {
      await expect(ctx.glazewm(command)).rejects.toThrow(
        /power-net.*"glazewm".*permissions\.providers/s,
      );
    }
    expect(runWorkspaceFocus).not.toHaveBeenCalled();
    expect(fake.providers).toHaveLength(0);
  });

  it('preserves the runtime rejection from workspace focus', async () => {
    const error = new Error('workspace no longer exists');
    runWorkspaceFocus.mockRejectedValueOnce(error);
    const { ctx } = make(workspaceModule);
    await expect(ctx.glazewm('focus --workspace 2')).rejects.toBe(error);
  });

  it('dispose unsubscribes provider subscriptions made through ctx', async () => {
    const handle = make();
    handle.ctx.providers.get('battery').subscribe(() => undefined);
    handle.dispose();
    await Promise.resolve();
    expect(fake.providers[0]?.stopped).toBe(true);
  });

  it('icons.render uses the core renderer with levels', () => {
    const el = make().ctx.icons.render('battery', { level: 1, charging: true });
    expect(el.dataset.icon).toBe('battery_charging_4');
  });

  it('exec runs only declared execs with static args', async () => {
    const { ctx } = make();
    fake.queueSpawn({ stdout: ['done'], stderr: ['w'], code: 0 });
    await expect(ctx.exec('wifi-settings')).resolves.toEqual({
      stdout: 'done',
      stderr: 'w',
      code: 0,
    });
    expect(fake.spawned[0]).toMatchObject({
      program: 'explorer',
      args: ['ms-settings:network-wifi'],
    });
    await expect(ctx.exec('nope')).rejects.toThrow(/exec "nope".*not declared/);
  });

  describe('exec params', () => {
    const templated: Manifest = {
      ...powerNet,
      execs: {
        open: {
          program: 'start',
          argsTemplate: ['--app={app}', '--n', '{n}'],
          params: {
            app: { type: 'string', maxLength: 20 },
            n: { type: 'integer', min: 1, max: 5 },
          },
        },
        'wifi-settings': { program: 'explorer', args: ['ms-settings:network-wifi'] },
      },
    };

    it('substitutes validated params into the args passed to the shell', async () => {
      const { ctx } = make(templated);
      fake.queueSpawn({ stdout: ['ok'], stderr: [], code: 0 });
      await ctx.exec('open', { app: 'Notepad', n: '3' });
      expect(fake.spawned[0]).toMatchObject({
        program: 'start',
        args: ['--app=Notepad', '--n', '3'],
      });
    });

    it('rejects invalid params without spawning', async () => {
      const { ctx } = make(templated);
      await expect(ctx.exec('open', { app: 'x;calc', n: '3' })).rejects.toThrow(
        'module "power-net": exec "open" param "app" must match',
      );
      await expect(ctx.exec('open', { app: 'a', n: '9' })).rejects.toThrow(
        'module "power-net": exec "open" param "n" must be <= 5',
      );
      await expect(ctx.exec('open', { app: 'a' })).rejects.toThrow(
        'module "power-net": exec "open" param "n" is missing',
      );
      await expect(ctx.exec('open')).rejects.toThrow(/param "app" is missing/);
      await expect(ctx.exec('open', { app: 'a', n: '1', z: '1' })).rejects.toThrow(
        'param "z" is not declared',
      );
      expect(fake.spawned).toHaveLength(0);
    });

    it('rejects params on a static exec without spawning', async () => {
      const { ctx } = make(templated);
      await expect(ctx.exec('wifi-settings', { a: 'b' })).rejects.toThrow(
        'module "power-net": exec "wifi-settings" takes no params',
      );
      expect(fake.spawned).toHaveLength(0);
    });
  });

  it('schedule goes through the runtime scheduler and dispose cancels it', async () => {
    const handle = make();
    const fn = vi.fn();
    handle.ctx.schedule(1000, fn);
    await vi.advanceTimersByTimeAsync(2500);
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(2);
    handle.dispose();
    const calls = fn.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(fn.mock.calls).toHaveLength(calls);
  });

  it('the canceller returned by schedule stops only that timer', async () => {
    const { ctx } = make();
    const fn = vi.fn();
    const stop = ctx.schedule(1000, fn);
    stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(fn).not.toHaveBeenCalled();
  });

  it('visible is the runtime visibility store', () => {
    const seen: boolean[] = [];
    make().ctx.visible.subscribe((v) => seen.push(v));
    expect(seen).toEqual([true]);
  });

  it('log is prefixed with the module id', () => {
    const { ctx } = make();
    ctx.log.info('a', 1);
    ctx.log.warn('b');
    ctx.log.error('c', { x: 1 });
    expect(log.info).toHaveBeenCalledWith('[power-net] a 1');
    expect(log.warn).toHaveBeenCalledWith('[power-net] b');
    expect(log.error).toHaveBeenCalledWith('[power-net] c {"x":1}');
  });

  describe('with a bus', () => {
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    const buses: Bus[] = [];
    afterEach(() => {
      for (const b of buses.splice(0)) b.close();
    });
    function pair() {
      const hub = createChannelHub();
      const mine = createBus({ from: 'win-a', channelFactory: hub.factory, log });
      const other = createBus({ from: 'win-b', channelFactory: hub.factory, log });
      buses.push(mine, other);
      return { mine, other };
    }

    it('ctx.emit reaches another window under the module-prefixed topic', async () => {
      const { mine, other } = pair();
      const seen = vi.fn();
      other.on('power-net:t', seen);
      make(powerNet, mine).ctx.emit('t', 1);
      await flush();
      expect(seen.mock.calls).toEqual([[1, { from: 'win-a' }]]);
    });

    it('ctx.on receives own-topic messages from another window', async () => {
      const { mine, other } = pair();
      const cb = vi.fn();
      make(powerNet, mine).ctx.on('t', cb);
      other.emit('power-net:t', { x: 1 });
      await flush();
      expect(cb.mock.calls).toEqual([[{ x: 1 }]]);
    });

    it('ctx.on can listen to another module topic', async () => {
      const { mine, other } = pair();
      const cb = vi.fn();
      make(powerNet, mine).ctx.on('quota:low', cb);
      other.emit('quota:low', true);
      await flush();
      expect(cb.mock.calls).toEqual([[true]]);
    });

    it('does not log "not available" for emit/on when a bus is present', () => {
      const { ctx } = make(powerNet, pair().mine);
      ctx.emit('t', 1);
      ctx.on('t', () => undefined)();
      const messages = log.warn.mock.calls.map(([m]) => m);
      expect(messages.filter((m) => m.includes('not available'))).toHaveLength(0);
    });

    it('the canceller returned by ctx.on stops only that subscription', async () => {
      const { mine, other } = pair();
      const { ctx } = make(powerNet, mine);
      const gone = vi.fn();
      const kept = vi.fn();
      ctx.on('t', gone)();
      ctx.on('t', kept);
      other.emit('power-net:t', 1);
      await flush();
      expect(gone).not.toHaveBeenCalled();
      expect(kept).toHaveBeenCalledTimes(1);
    });

    it('dispose removes ctx.on subscriptions and later emit/on are no-ops', async () => {
      const { mine, other } = pair();
      const handle = make(powerNet, mine);
      const cb = vi.fn();
      const seen = vi.fn();
      handle.ctx.on('t', cb);
      other.on('power-net:t', seen);
      handle.dispose();
      other.emit('power-net:t', 1);
      handle.ctx.emit('t', 2);
      handle.ctx.on('t', cb)();
      await flush();
      expect(cb).not.toHaveBeenCalled();
      expect(seen.mock.calls).toEqual([[1, { from: 'win-b' }]]);
    });

    it('ctx.emit with an invalid topic throws', () => {
      const { ctx } = make(powerNet, pair().mine);
      expect(() => {
        ctx.emit('Bad Topic', 1);
      }).toThrow(/Bad Topic/);
    });

    it('ctx.on rejects the reserved axi: namespace', () => {
      const { ctx } = make(powerNet, pair().mine);
      expect(() => ctx.on('axi:sidebar:close', () => undefined)).toThrow(/axi/);
    });
  });

  describe('with overlays', () => {
    type Overlays = NonNullable<ContextDeps['overlays']>;
    const openPanel = vi.fn<Overlays['openPanel']>();
    const openSidebar = vi.fn<Overlays['openSidebar']>();
    const closePanel = vi.fn<Overlays['closePanel']>();
    const overlays = {
      openPanel,
      openSidebar,
      closePanel,
    } satisfies Overlays;
    const withoutKeys = (keys: (keyof Manifest)[]): Manifest => {
      const copy: Record<string, unknown> = { ...quota };
      for (const key of keys) delete copy[key];
      return copy as unknown as Manifest;
    };

    beforeEach(() => {
      openPanel.mockReset().mockResolvedValue(undefined);
      openSidebar.mockReset().mockResolvedValue(undefined);
      closePanel.mockReset();
    });

    it('openPanel delegates with the manifest panelMode and the module id as section', () => {
      make(quota, undefined, overlays).ctx.openPanel({ a: 1 });
      expect(openPanel.mock.calls).toEqual([['quota', { a: 1 }, 'popover', 'quota']]);
    });

    it("openPanel falls back to 'popover' when the manifest has no panelMode", () => {
      make(withoutKeys(['panelMode']), undefined, overlays).ctx.openPanel();
      expect(openPanel.mock.calls).toEqual([['quota', undefined, 'popover', 'quota']]);
    });

    it('opts.mode wins over the manifest panelMode', () => {
      make(quota, undefined, overlays).ctx.openPanel(1, { mode: 'sidebar' });
      expect(openPanel.mock.calls).toEqual([['quota', 1, 'sidebar', 'quota']]);
    });

    it('passes no sectionId when the manifest has no sidebarSection', () => {
      make(withoutKeys(['sidebarSection']), undefined, overlays).ctx.openPanel('p');
      expect(openPanel.mock.calls).toEqual([['quota', 'p', 'popover', undefined]]);
    });

    it('a module without a panel in its manifest: warns and does not delegate', () => {
      make(withoutKeys(['panel', 'panelMode']), undefined, overlays).ctx.openPanel();
      expect(openPanel).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/^\[quota\].*panel/));
    });

    it('openSidebar delegates with the section, defaulting to the module id', () => {
      const { ctx } = make(quota, undefined, overlays);
      ctx.openSidebar('other');
      ctx.openSidebar();
      expect(openSidebar.mock.calls).toEqual([['other'], ['quota']]);
    });

    it('closePanel delegates', () => {
      make(quota, undefined, overlays).ctx.closePanel();
      expect(closePanel).toHaveBeenCalledTimes(1);
    });

    it('does not log "not available" for the overlay APIs', () => {
      const { ctx } = make(quota, undefined, overlays);
      ctx.openPanel();
      ctx.openSidebar();
      ctx.closePanel();
      const messages = log.warn.mock.calls.map(([m]) => m);
      expect(messages.filter((m) => m.includes('not available'))).toHaveLength(0);
    });
  });

  describe('stage', () => {
    const staged: Manifest = { ...powerNet, stage: 'stage.js' };
    const withStage = (manifest: Manifest, stage?: ContextDeps['stage']): ContextHandle => {
      const entry: RegistryEntry = {
        id: manifest.id,
        manifest,
        status: 'resolved',
        baseUrl: `../modules/${manifest.id}/`,
      };
      return createModuleContext({
        entry,
        providers: createProviders(fake),
        shell: createShell(fake),
        scheduler,
        visible: writable(true),
        log,
        ...(stage ? { stage } : {}),
      });
    };

    it('reports the monitor of its window once known', () => {
      const entry: RegistryEntry = {
        id: staged.id,
        manifest: staged,
        status: 'resolved',
        baseUrl: '',
      };
      let name: string | null = null;
      const { ctx } = createModuleContext({
        entry,
        providers: createProviders(fake),
        shell: createShell(fake),
        scheduler,
        visible: writable(true),
        log,
        monitor: () => name,
      });
      expect(ctx.monitor).toBeNull();
      name = 'A';
      expect(ctx.monitor).toBe('A');
      expect(withStage(staged).ctx.monitor).toBeNull();
    });

    it('openStage and closeStage delegate to the launcher', () => {
      const open = vi.fn(() => Promise.resolve());
      const close = vi.fn();
      const { ctx } = withStage(staged, { open, close });
      ctx.openStage();
      ctx.closeStage();
      expect(open).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('openStage logs a failed start', async () => {
      const open = vi.fn(() => Promise.reject(new Error('no preset')));
      withStage(staged, { open, close: vi.fn() }).ctx.openStage();
      await vi.advanceTimersByTimeAsync(0);
      expect(log.error).toHaveBeenCalledWith(expect.stringMatching(/openStage failed: no preset/));
    });

    it('openStage warns without a stage entry or without a launcher', () => {
      const open = vi.fn(() => Promise.resolve());
      withStage(powerNet, { open, close: vi.fn() }).ctx.openStage();
      expect(open).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/declares no stage/));
      const { ctx } = withStage(staged);
      ctx.openStage();
      ctx.closeStage();
      expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/openStage is not available/));
      expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/closeStage is not available/));
    });
  });

  it('later-milestone APIs are stubs that log and never throw', async () => {
    const { ctx } = make();
    expect(typeof ctx.spawn('x', () => undefined)).toBe('function');
    ctx.openPanel();
    ctx.openSidebar();
    ctx.closePanel();
    ctx.notify({ level: 'info', text: 't' });
    ctx.emit('t', 1);
    ctx.on('t', () => undefined)();
    await ctx.toast({ title: 't', body: 'b' });
    await expect(ctx.http({ url: 'http://127.0.0.1:8317' })).resolves.toMatchObject({
      ok: false,
      error: 'not_available',
    });
    const messages = log.warn.mock.calls.map(([m]) => m);
    expect(messages.filter((m) => m.includes('not available until M3'))).toHaveLength(7);
    expect(messages.filter((m) => m.includes('not available until M4'))).toHaveLength(2);
  });
});
