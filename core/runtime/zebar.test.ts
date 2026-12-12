import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createProvider: vi.fn(),
  shellExec: vi.fn(),
  startWidgetPreset: vi.fn(),
  startWidget: vi.fn(),
  currentWidget: vi.fn(),
}));
vi.mock('zebar', () => mocks);

import { powerNet } from '../sdk/manifest.fixtures';
import { createModuleContext } from '../slots/context';
import { createProviders } from './providers';
import { createScheduler } from './scheduler';
import { createShell } from './shell';
import { writable } from './store';
import {
  ORPHAN_EVENT_LIMIT,
  ORPHAN_PID_LIMIT,
  createRealZebarPort,
  type WidgetPlacement,
} from './zebar';

const invoke = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };
  invoke.mockResolvedValue(undefined);
});

type ShellEvent =
  | { type: 'stdout' | 'stderr' | 'error'; data: string }
  | { type: 'terminated'; data: { code: number | null; signal: number | null } };

/**
 * Fake `__TAURI_INTERNALS__` for raw `shell-emit` IPC. `emit` delivers a payload to every
 * handler registered through `plugin:event|listen` for `shell-emit`, like Tauri does
 * (the handler receives `{ event, id, payload }`).
 */
function installTauriFake(
  opts: {
    spawn?: () => unknown;
    listen?: () => Promise<unknown>;
  } = {},
) {
  const callbacks = new Map<number, (event: unknown) => void>();
  const handlers: number[] = [];
  const calls: { command: string; args: unknown }[] = [];
  let nextCallbackId = 1;
  const fakeInvoke = vi.fn((command: string, args?: unknown) => {
    calls.push({ command, args });
    if (command === 'plugin:event|listen') {
      const a = args as { event: string; handler: number };
      if (a.event === 'shell-emit') handlers.push(a.handler);
      return opts.listen ? opts.listen() : Promise.resolve(1);
    }
    if (command === 'shell_spawn') {
      return Promise.resolve(opts.spawn ? opts.spawn() : 42);
    }
    return Promise.resolve(undefined);
  });
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
    invoke: fakeInvoke,
    transformCallback: (cb: (event: unknown) => void) => {
      const id = nextCallbackId++;
      callbacks.set(id, cb);
      return id;
    },
  };
  return {
    calls,
    commands: () => calls.map((c) => c.command),
    listenCount: () => calls.filter((c) => c.command === 'plugin:event|listen').length,
    emit: (pid: number, event: ShellEvent) => {
      for (const id of handlers) {
        callbacks.get(id)?.({ event: 'shell-emit', id: 0, payload: { pid, event } });
      }
    },
  };
}

function connectGlazeWm(runCommand: (command: string) => Promise<unknown>) {
  const raw = {
    output: null as unknown,
    error: null,
    onOutput: vi.fn<(cb: (output: unknown) => void) => void>(),
    onError: vi.fn(),
    stop: vi.fn().mockResolvedValue(undefined),
  };
  mocks.createProvider.mockReturnValueOnce(raw);
  const port = createRealZebarPort();
  const visible = writable(true);
  const scheduler = createScheduler({ visible });
  const handle = createModuleContext({
    entry: {
      id: 'workspaces',
      manifest: { ...powerNet, id: 'workspaces', permissions: { providers: ['glazewm'] } },
      status: 'resolved',
      baseUrl: '../modules/workspaces/',
    },
    providers: createProviders(port),
    shell: createShell(port),
    scheduler,
    visible,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  });
  onTestFinished(() => {
    handle.dispose();
    scheduler.dispose();
  });
  handle.ctx.providers.get('glazewm').subscribe(() => undefined);
  raw.output = { runCommand };
  expect(raw.onOutput).toHaveBeenCalledOnce();
  raw.onOutput.mock.calls[0]?.[0](raw.output);
  return handle.ctx;
}

describe('real ZebarPort', () => {
  it('wraps providers and forwards callbacks', async () => {
    const raw = {
      output: { a: 1 },
      error: null,
      onOutput: vi.fn(),
      onError: vi.fn(),
      restart: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockResolvedValue(undefined),
    };
    mocks.createProvider.mockReturnValue(raw);
    const handle = createRealZebarPort().createProvider({ type: 'cpu' });
    expect(mocks.createProvider).toHaveBeenCalledWith({ type: 'cpu' });
    expect(handle.output).toEqual({ a: 1 });
    expect(handle.error).toBeNull();
    const cb = vi.fn();
    handle.onOutput(cb);
    handle.onError(cb);
    expect(raw.onOutput).toHaveBeenCalledWith(cb);
    expect(raw.onError).toHaveBeenCalledWith(cb);
    await handle.restart();
    await handle.stop();
    expect(raw.restart).toHaveBeenCalled();
    expect(raw.stop).toHaveBeenCalled();
  });

  it('routes workspace focus through the existing GlazeWM provider output', async () => {
    const runCommand = vi.fn().mockResolvedValue({});
    const ctx = connectGlazeWm(runCommand);
    const command = "focus --workspace 'Web Apps'";

    await expect(ctx.glazewm(command)).resolves.toBeUndefined();

    expect(runCommand.mock.calls).toEqual([[command]]);
    expect(mocks.createProvider.mock.calls).toEqual([[{ type: 'glazewm' }]]);
  });

  it('propagates rejection from GlazeWM provider output', async () => {
    const error = new Error('GlazeWM connection closed');
    const runCommand = vi.fn().mockRejectedValueOnce(error);
    const ctx = connectGlazeWm(runCommand);

    await expect(ctx.glazewm('focus --workspace 2')).rejects.toBe(error);
  });

  it('shellExec maps code to exitCode', async () => {
    mocks.shellExec.mockResolvedValue({ code: 2, signal: null, stdout: 'o', stderr: 'e' });
    const out = await createRealZebarPort().shellExec('x', ['a'], { cwd: 'c' });
    expect(mocks.shellExec).toHaveBeenCalledWith('x', ['a'], { cwd: 'c' });
    expect(out).toEqual({ stdout: 'o', stderr: 'e', exitCode: 2 });
    await createRealZebarPort().shellExec('y');
    expect(mocks.shellExec).toHaveBeenLastCalledWith('y', [], undefined);
  });

  describe('shellSpawn over raw Tauri IPC', () => {
    it('registers the shell-emit listener before invoking shell_spawn, then exposes the pid', async () => {
      const tauri = installTauriFake();
      const spawned = await createRealZebarPort().shellSpawn('x', ['a', 'b'], { cwd: 'c' });
      expect(tauri.commands()).toEqual(['plugin:event|listen', 'shell_spawn']);
      expect(tauri.calls[0]?.args).toEqual({
        event: 'shell-emit',
        target: { kind: 'Any' },
        handler: expect.any(Number) as unknown,
      });
      expect(tauri.calls[1]?.args).toEqual({
        program: 'x',
        args: ['a', 'b'],
        options: { cwd: 'c' },
      });
      expect(spawned.pid).toBe(42);
    });

    it('defaults args to [] and options to {}', async () => {
      const tauri = installTauriFake();
      await createRealZebarPort().shellSpawn('x');
      expect(tauri.calls[1]?.args).toEqual({ program: 'x', args: [], options: {} });
    });

    it('does not call shell_spawn until the listener registration resolved', async () => {
      let finishListen: (v: unknown) => void = () => undefined;
      const tauri = installTauriFake({
        listen: () => new Promise((resolve) => (finishListen = resolve)),
      });
      const pending = createRealZebarPort().shellSpawn('x');
      await Promise.resolve();
      await Promise.resolve();
      expect(tauri.commands()).toEqual(['plugin:event|listen']);
      finishListen(1);
      await pending;
      expect(tauri.commands()).toEqual(['plugin:event|listen', 'shell_spawn']);
    });

    it('delivers stdout emitted after shell_spawn resolved but before onStdout was registered', async () => {
      const tauri = installTauriFake();
      const spawned = await createRealZebarPort().shellSpawn('x');
      tauri.emit(42, { type: 'stdout', data: 'late-registration' });
      await Promise.resolve();
      const lines: string[] = [];
      spawned.onStdout((l) => lines.push(l));
      expect(lines).toEqual(['late-registration']);
      tauri.emit(42, { type: 'stdout', data: 'live' });
      expect(lines).toEqual(['late-registration', 'live']);
    });

    it('delivers stdout and stderr emitted before shell_spawn resolved (buffered by pid)', async () => {
      let resolveSpawn: (pid: number) => void = () => undefined;
      const tauri = installTauriFake({
        spawn: () => new Promise<number>((resolve) => (resolveSpawn = resolve)),
      });
      const pending = createRealZebarPort().shellSpawn('x');
      await vi.waitFor(() => expect(tauri.commands()).toContain('shell_spawn'));
      tauri.emit(42, { type: 'stdout', data: 'early-out' });
      tauri.emit(42, { type: 'stderr', data: 'early-err' });
      resolveSpawn(42);
      const spawned = await pending;
      const out: string[] = [];
      const err: string[] = [];
      spawned.onStdout((l) => out.push(l));
      spawned.onStderr((l) => err.push(l));
      expect(out).toEqual(['early-out']);
      expect(err).toEqual(['early-err']);
    });

    it('ignores events from other pids, including ones buffered before spawn resolved', async () => {
      let resolveSpawn: (pid: number) => void = () => undefined;
      const tauri = installTauriFake({
        spawn: () => new Promise<number>((resolve) => (resolveSpawn = resolve)),
      });
      const pending = createRealZebarPort().shellSpawn('x');
      await vi.waitFor(() => expect(tauri.commands()).toContain('shell_spawn'));
      tauri.emit(99, { type: 'stdout', data: 'other-early' });
      tauri.emit(42, { type: 'stdout', data: 'mine-early' });
      resolveSpawn(42);
      const spawned = await pending;
      tauri.emit(99, { type: 'stdout', data: 'other-late' });
      tauri.emit(99, { type: 'terminated', data: { code: 1, signal: null } });
      tauri.emit(42, { type: 'stdout', data: 'mine-late' });
      const out: string[] = [];
      const exits = vi.fn();
      spawned.onStdout((l) => out.push(l));
      spawned.onExit(exits);
      expect(out).toEqual(['mine-early', 'mine-late']);
      expect(exits).not.toHaveBeenCalled();
    });

    it('delivers exit as { code, signal } after the stdout that preceded it (late registration)', async () => {
      const tauri = installTauriFake();
      const spawned = await createRealZebarPort().shellSpawn('x');
      tauri.emit(42, { type: 'stdout', data: 'a' });
      tauri.emit(42, { type: 'terminated', data: { code: 5, signal: null } });
      const order: string[] = [];
      const statuses: unknown[] = [];
      spawned.onStdout((l) => order.push(`out:${l}`));
      spawned.onExit((s) => {
        statuses.push(s);
        order.push('exit');
      });
      expect(order).toEqual(['out:a', 'exit']);
      expect(statuses).toEqual([{ code: 5, signal: null }]);
    });

    it('delivers exit after stdout when callbacks are registered before any event', async () => {
      const tauri = installTauriFake();
      const spawned = await createRealZebarPort().shellSpawn('x');
      const order: string[] = [];
      const statuses: unknown[] = [];
      spawned.onStdout((l) => order.push(`out:${l}`));
      spawned.onExit((s) => {
        statuses.push(s);
        order.push('exit');
      });
      tauri.emit(42, { type: 'stdout', data: 'hi' });
      tauri.emit(42, { type: 'terminated', data: { code: 0, signal: null } });
      expect(order).toEqual(['out:hi', 'exit']);
      expect(statuses).toEqual([{ code: 0, signal: null }]);
    });

    it('normalises a missing code/signal to null and replays exit to a late onExit', async () => {
      const tauri = installTauriFake();
      const spawned = await createRealZebarPort().shellSpawn('x');
      tauri.emit(42, { type: 'terminated', data: {} as { code: null; signal: null } });
      const exits = vi.fn();
      spawned.onExit(exits);
      expect(exits.mock.calls).toEqual([[{ code: null, signal: null }]]);
    });

    it('maps error events to stderr lines', async () => {
      const tauri = installTauriFake();
      const spawned = await createRealZebarPort().shellSpawn('x');
      tauri.emit(42, { type: 'error', data: 'spawn exploded' });
      const err: string[] = [];
      spawned.onStderr((l) => err.push(l));
      expect(err).toEqual(['spawn exploded']);
    });

    it('uses one shell-emit listener across several spawns and routes by pid', async () => {
      let nextPid = 10;
      const tauri = installTauriFake({ spawn: () => nextPid++ });
      const port = createRealZebarPort();
      const a = await port.shellSpawn('a');
      const b = await port.shellSpawn('b');
      const c = await port.shellSpawn('c');
      expect(tauri.listenCount()).toBe(1);
      expect([a.pid, b.pid, c.pid]).toEqual([10, 11, 12]);
      const seen: string[] = [];
      a.onStdout((l) => seen.push(`a:${l}`));
      b.onStdout((l) => seen.push(`b:${l}`));
      c.onStdout((l) => seen.push(`c:${l}`));
      tauri.emit(11, { type: 'stdout', data: '1' });
      tauri.emit(10, { type: 'stdout', data: '2' });
      expect(seen).toEqual(['b:1', 'a:2']);
    });

    it('does not start a second listener for concurrent first spawns', async () => {
      let nextPid = 10;
      const tauri = installTauriFake({ spawn: () => nextPid++ });
      const port = createRealZebarPort();
      await Promise.all([port.shellSpawn('a'), port.shellSpawn('b')]);
      expect(tauri.listenCount()).toBe(1);
    });

    it('rejects when listener registration fails, without spawning, and a later call retries', async () => {
      let failing = true;
      const tauri = installTauriFake({
        listen: () => (failing ? Promise.reject(new Error('listen denied')) : Promise.resolve(1)),
      });
      const port = createRealZebarPort();
      await expect(port.shellSpawn('x')).rejects.toThrow('listen denied');
      expect(tauri.commands()).toEqual(['plugin:event|listen']);
      failing = false;
      const spawned = await port.shellSpawn('x');
      expect(spawned.pid).toBe(42);
      expect(tauri.listenCount()).toBe(2);
    });

    it('bounds output buffered for unknown pids', async () => {
      let resolveSpawn: (pid: number) => void = () => undefined;
      const tauri = installTauriFake({
        spawn: () => new Promise<number>((resolve) => (resolveSpawn = resolve)),
      });
      const pending = createRealZebarPort().shellSpawn('x');
      await vi.waitFor(() => expect(tauri.commands()).toContain('shell_spawn'));
      tauri.emit(42, { type: 'stdout', data: 'evicted' });
      for (let pid = 1000; pid < 1000 + ORPHAN_PID_LIMIT; pid++) {
        tauri.emit(pid, { type: 'stdout', data: 'other' });
      }
      for (let i = 0; i <= ORPHAN_EVENT_LIMIT; i++) {
        tauri.emit(7, { type: 'stdout', data: String(i) });
      }
      resolveSpawn(42);
      const evicted: string[] = [];
      (await pending).onStdout((l) => evicted.push(l));
      expect(evicted).toEqual([]);

      // A pid keeps only its newest ORPHAN_EVENT_LIMIT events.
      const tauri2 = installTauriFake({
        spawn: () => {
          for (let i = 0; i <= ORPHAN_EVENT_LIMIT; i++) {
            tauri2.emit(42, { type: 'stdout', data: String(i) });
          }
          return 42;
        },
      });
      const lines: string[] = [];
      (await createRealZebarPort().shellSpawn('y')).onStdout((l) => lines.push(l));
      expect(lines).toHaveLength(ORPHAN_EVENT_LIMIT);
      expect(lines[0]).toBe('1');
    });

    it('rejects when shell_spawn fails', async () => {
      installTauriFake({ spawn: () => Promise.reject(new Error('No shell privileges')) });
      await expect(createRealZebarPort().shellSpawn('x')).rejects.toThrow('No shell privileges');
    });

    it('createShell(...).exec returns stdout emitted before shell_spawn resolved (gpu-temp regression)', async () => {
      let emit: ReturnType<typeof installTauriFake>['emit'] = () => undefined;
      const tauri = installTauriFake({
        spawn: () => {
          // Short-lived script: output and exit land before the spawn reply is processed.
          emit(42, { type: 'stdout', data: '63C\r\n' });
          emit(42, { type: 'terminated', data: { code: 0, signal: null } });
          return 42;
        },
      });
      emit = tauri.emit;
      const result = await createShell(createRealZebarPort()).exec('gpu-temp');
      expect(result).toEqual({ stdout: '63C', stderr: '', code: 0 });
    });
  });

  it('kill invokes shell_kill with { pid } (not processId)', async () => {
    await createRealZebarPort().kill(7);
    expect(invoke).toHaveBeenCalledWith('shell_kill', { pid: 7 });
  });

  it('write invokes shell_write with { pid, buffer: number[] } for strings and bytes', async () => {
    const port = createRealZebarPort();
    await port.write(7, 'ab');
    expect(invoke).toHaveBeenLastCalledWith('shell_write', { pid: 7, buffer: [97, 98] });
    await port.write(7, new Uint8Array([1, 2]));
    expect(invoke).toHaveBeenLastCalledWith('shell_write', { pid: 7, buffer: [1, 2] });
  });

  it('kill rejects when __TAURI_INTERNALS__ is missing', async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    await expect(createRealZebarPort().kill(1)).rejects.toThrow(/__TAURI_INTERNALS__/);
  });

  it('currentMonitor invokes plugin:window|current_monitor (Window has no such method)', async () => {
    const invoke = vi.fn(() =>
      Promise.resolve({
        name: '\\\\.\\DISPLAY1',
        position: { x: 0, y: 0, extra: 1 },
        size: { width: 1920, height: 1080 },
        scaleFactor: 1.25,
        workArea: {
          position: { x: 0, y: 50, extra: 1 },
          size: { width: 1920, height: 1030 },
        },
      }),
    );
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };
    await expect(createRealZebarPort().currentMonitor()).resolves.toEqual({
      name: '\\\\.\\DISPLAY1',
      position: { x: 0, y: 0 },
      size: { width: 1920, height: 1080 },
      scaleFactor: 1.25,
      workArea: { x: 0, y: 50, width: 1920, height: 1030 },
    });
    expect(invoke).toHaveBeenCalledWith('plugin:window|current_monitor', undefined);
  });

  it('currentMonitor handles null and a nameless monitor', async () => {
    const invoke = vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>(() =>
      Promise.resolve(null),
    );
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };
    await expect(createRealZebarPort().currentMonitor()).resolves.toBeNull();
    invoke.mockResolvedValue({
      position: { x: 1, y: 2 },
      size: { width: 3, height: 4 },
      scaleFactor: 1,
      workArea: { position: { x: 1, y: 2 }, size: { width: 3, height: 4 } },
    });
    expect((await createRealZebarPort().currentMonitor())?.name).toBeNull();
  });

  it('startWidgetPreset forwards', async () => {
    mocks.startWidgetPreset.mockResolvedValue(undefined);
    await createRealZebarPort().startWidgetPreset('panel', 'default', { packId: 'p' });
    expect(mocks.startWidgetPreset).toHaveBeenCalledWith('panel', 'default', { packId: 'p' });
  });

  it('startWidget forwards name and placement with empty args', async () => {
    mocks.startWidget.mockResolvedValue(undefined);
    const placement: WidgetPlacement = {
      anchor: 'top_left',
      offsetX: '10px',
      offsetY: '48px',
      width: '360px',
      height: '560px',
      monitorSelection: { type: 'name', match: '\\\\.\\DISPLAY1' },
      dockToEdge: { enabled: false, edge: null, windowMargin: '0px' },
    };
    await createRealZebarPort().startWidget('panel', placement);
    expect(mocks.startWidget).toHaveBeenCalledWith('panel', placement, {});
  });

  it('startWidget propagates rejection', async () => {
    mocks.startWidget.mockRejectedValue(new Error('nope'));
    await expect(
      createRealZebarPort().startWidget('panel', {
        anchor: 'top_left',
        offsetX: '0px',
        offsetY: '0px',
        width: '1px',
        height: '1px',
        monitorSelection: { type: 'name', match: 'm' },
        dockToEdge: { enabled: false, edge: null, windowMargin: '0px' },
      }),
    ).rejects.toThrow('nope');
  });

  it('closeSelf closes the current widget', async () => {
    const close = vi.fn(() => Promise.resolve());
    mocks.currentWidget.mockReturnValue({ close });
    await createRealZebarPort().closeSelf();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('packDir derives the pack folder from the widget html path', () => {
    mocks.currentWidget.mockReturnValue({
      htmlPath: 'C:\\Users\\u\\.glzr\\zebar\\axi-bar\\dist\\bar.html',
    });
    expect(createRealZebarPort().packDir()).toBe('C:\\Users\\u\\.glzr\\zebar\\axi-bar');
  });

  it('packId reads the current widget pack id', () => {
    mocks.currentWidget.mockReturnValue({ packId: 'my-pack' });
    expect(createRealZebarPort().packId()).toBe('my-pack');
  });

  it('onFocusChanged forwards the payload and returns the unlisten function', async () => {
    const unlisten = vi.fn();
    let handler: ((event: { payload: boolean }) => void) | undefined;
    const onFocusChanged = vi.fn((cb: (event: { payload: boolean }) => void) => {
      handler = cb;
      return Promise.resolve(unlisten);
    });
    mocks.currentWidget.mockReturnValue({ tauriWindow: { onFocusChanged } });
    const seen = vi.fn();
    const stop = await createRealZebarPort().onFocusChanged(seen);
    handler?.({ payload: false });
    handler?.({ payload: true });
    expect(seen.mock.calls).toEqual([[false], [true]]);
    expect(unlisten).not.toHaveBeenCalled();
    stop();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  describe('setSelfTop', () => {
    function widget(pos: { x: number; y: number }, size: { width: number; height: number }) {
      mocks.currentWidget.mockReturnValue({
        tauriWindow: {
          label: 'widget-1',
          outerPosition: () => Promise.resolve(pos),
          outerSize: () => Promise.resolve(size),
        },
      });
    }
    const sets = () =>
      invoke.mock.calls
        .filter(([c]) => c === 'plugin:window|set_position' || c === 'plugin:window|set_size')
        .map(([c, a]): [unknown, unknown] => [c, (a as { value: unknown }).value]);

    it('moves the top edge down and keeps the bottom edge (twice, for mixed-DPI monitors)', async () => {
      widget({ x: 1520, y: 0 }, { width: 400, height: 1080 });
      await createRealZebarPort().setSelfTop(40);
      const size = ['plugin:window|set_size', { Physical: { width: 400, height: 1040 } }];
      const pos = ['plugin:window|set_position', { Physical: { x: 1520, y: 40 } }];
      expect(sets()).toEqual([size, pos, size, pos]);
    });

    it('is a no-op when the window already starts at or below the requested top', async () => {
      widget({ x: 1520, y: 40 }, { width: 400, height: 1040 });
      await createRealZebarPort().setSelfTop(40);
      expect(sets()).toEqual([]);
    });
  });
});
