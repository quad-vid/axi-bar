// The ONLY file in the repo that imports 'zebar' (PRD §4.2). Everything else talks to `ZebarPort`.
import {
  createProvider as zebarCreateProvider,
  currentWidget,
  shellExec as zebarShellExec,
  startWidget as zebarStartWidget,
  startWidgetPreset as zebarStartWidgetPreset,
  type ProviderConfig,
  type WidgetPlacement,
} from 'zebar';
import type { ProviderName } from '../sdk/types';
import { packDirFromHtmlPath } from '../settings/file-io';

export type { WidgetPlacement };

export type ProviderConfigLike = { type: ProviderName } & Record<string, unknown>;

export interface ProviderHandle {
  /** Latest output; `null` when the latest emission was an error. */
  readonly output: unknown;
  readonly error: string | null;
  /** Zebar offers no way to remove listeners: register once per handle. */
  onOutput(cb: (output: unknown) => void): void;
  onError(cb: (error: string) => void): void;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

export interface ShellOptions {
  cwd?: string;
  env?: Record<string, string>;
}

export interface ShellExecResult {
  stdout: string;
  stderr: string;
  /** Normalised from zebar's `code`. `null` when killed by a signal. */
  exitCode: number | null;
}

/** zebar 3.3.1 types say `exitCode`, the runtime sends `code` (S1). The port follows the runtime. */
export interface ShellExit {
  code: number | null;
  signal: number | null;
}

export interface SpawnedProcess {
  readonly pid: number;
  onStdout(cb: (line: string) => void): void;
  onStderr(cb: (line: string) => void): void;
  onExit(cb: (status: ShellExit) => void): void;
}

export interface MonitorInfo {
  name: string | null;
  position: { x: number; y: number };
  size: { width: number; height: number };
  scaleFactor: number;
  /** Usable area (physical px), excluding docked bars. */
  workArea: { x: number; y: number; width: number; height: number };
}

export interface ZebarPort {
  createProvider(config: ProviderConfigLike): ProviderHandle;
  shellExec(
    program: string,
    args?: readonly string[],
    options?: ShellOptions,
  ): Promise<ShellExecResult>;
  shellSpawn(
    program: string,
    args?: readonly string[],
    options?: ShellOptions,
  ): Promise<SpawnedProcess>;
  /** Raw IPC `shell_kill { pid }`: zebar's own `kill()` is broken in 3.3.1 (S1). */
  kill(pid: number): Promise<void>;
  /** Raw IPC `shell_write { pid, buffer }`. */
  write(pid: number, data: string | Uint8Array): Promise<void>;
  currentMonitor(): Promise<MonitorInfo | null>;
  startWidgetPreset(widget: string, preset: string, args?: { packId?: string }): Promise<void>;
  startWidget(name: string, placement: WidgetPlacement): Promise<void>;
  /** Closes the current widget window. */
  closeSelf(): Promise<void>;
  /**
   * Moves this window's top edge down to `top` (physical px, virtual-screen coordinates), keeping
   * its bottom edge. No-op when the window already starts at or below `top`.
   */
  setSelfTop(top: number): Promise<void>;
  /** Absolute Windows path of the pack folder (holds `dist/` and `user/`). */
  packDir(): string;
  /** Id of the pack this widget belongs to (part of the window title `Zebar - <packId> / <widget>`). */
  packId(): string;
  /** Subscribes to window focus changes; resolves to the unlisten function. */
  onFocusChanged(cb: (focused: boolean) => void): Promise<() => void>;
}

interface TauriInternals {
  invoke: (command: string, args?: unknown) => Promise<unknown>;
  transformCallback: (cb: (event: unknown) => void, once?: boolean) => number;
}

function internals(): TauriInternals {
  const found = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (!found) throw new Error('__TAURI_INTERNALS__ is not available');
  return found;
}

/** One event of the `shell-emit` stream, normalised. `error` events are reported as stderr. */
type ProcessEvent =
  { type: 'stdout' | 'stderr'; line: string } | { type: 'exit'; status: ShellExit };

/** Bounds for output of pids that have no process object yet (other widgets' children too). */
export const ORPHAN_PID_LIMIT = 32;
export const ORPHAN_EVENT_LIMIT = 256;

function toProcessEvent(raw: unknown): ProcessEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { type, data } = raw as { type?: unknown; data?: unknown };
  if (type === 'terminated') {
    const status = (data ?? {}) as { code?: number | null; signal?: number | null };
    return { type: 'exit', status: { code: status.code ?? null, signal: status.signal ?? null } };
  }
  if (type !== 'stdout' && type !== 'stderr' && type !== 'error') return null;
  const line = typeof data === 'string' ? data : JSON.stringify(data);
  return { type: type === 'stdout' ? 'stdout' : 'stderr', line };
}

interface Child {
  readonly log: ProcessEvent[];
  readonly stdout: ((line: string) => void)[];
  readonly stderr: ((line: string) => void)[];
  readonly exit: ((status: ShellExit) => void)[];
}

function dispatch(child: Child, event: ProcessEvent): void {
  if (event.type === 'exit') for (const cb of child.exit) cb(event.status);
  else for (const cb of event.type === 'stdout' ? child.stdout : child.stderr) cb(event.line);
}

/**
 * Raw `shell_spawn` over Tauri IPC. zebar 3.3.1's `shellSpawn` subscribes to `shell-emit` only
 * after the spawn reply and never replays, so a short-lived child's output is lost (M2 trace:
 * first gpu-temp poll). Here one listener exists before any spawn, events are kept per pid until
 * the pid is known, and each process replays its log to callbacks registered later.
 */
function createSpawner(): (
  program: string,
  args: readonly string[],
  options: ShellOptions | undefined,
) => Promise<SpawnedProcess> {
  const children = new Map<number, Child>();
  const orphans = new Map<number, ProcessEvent[]>();
  let listening: Promise<unknown> | null = null;

  const onEmit = (message: unknown): void => {
    const payload = (message as { payload?: { pid?: unknown; event?: unknown } } | null)?.payload;
    if (typeof payload?.pid !== 'number') return;
    const event = toProcessEvent(payload.event);
    if (!event) return;
    const child = children.get(payload.pid);
    if (child) {
      // Long-lived streams keep only a bounded tail for callbacks registered late.
      child.log.push(event);
      if (child.log.length > ORPHAN_EVENT_LIMIT) child.log.shift();
      dispatch(child, event);
      if (event.type === 'exit') children.delete(payload.pid);
      return;
    }
    let pending = orphans.get(payload.pid);
    if (!pending) {
      if (orphans.size >= ORPHAN_PID_LIMIT) {
        const oldest = orphans.keys().next().value;
        if (oldest !== undefined) orphans.delete(oldest);
      }
      pending = [];
      orphans.set(payload.pid, pending);
    }
    pending.push(event);
    if (pending.length > ORPHAN_EVENT_LIMIT) pending.shift();
  };

  const listen = (): Promise<unknown> => {
    if (!listening) {
      const tauri = internals();
      listening = tauri
        .invoke('plugin:event|listen', {
          event: 'shell-emit',
          target: { kind: 'Any' },
          handler: tauri.transformCallback(onEmit),
        })
        .catch((error: unknown) => {
          listening = null;
          throw error;
        });
    }
    return listening;
  };

  return async (program, args, options) => {
    await listen();
    const pid = (await internals().invoke('shell_spawn', {
      program,
      args: [...args],
      options: options ?? {},
    })) as number;
    const child: Child = { log: orphans.get(pid) ?? [], stdout: [], stderr: [], exit: [] };
    orphans.delete(pid);
    if (!child.log.some((event) => event.type === 'exit')) children.set(pid, child);
    const replay = <T>(list: T[], cb: T, type: ProcessEvent['type']): void => {
      list.push(cb);
      for (const event of child.log) {
        if (event.type !== type) continue;
        if (event.type === 'exit') (cb as (s: ShellExit) => void)(event.status);
        else (cb as (l: string) => void)(event.line);
      }
    };
    return {
      pid,
      onStdout: (cb) => {
        replay(child.stdout, cb, 'stdout');
      },
      onStderr: (cb) => {
        replay(child.stderr, cb, 'stderr');
      },
      onExit: (cb) => {
        replay(child.exit, cb, 'exit');
      },
    };
  };
}

interface RawProvider {
  output: unknown;
  error: string | null;
  onOutput(cb: (output: unknown) => void): void;
  onError(cb: (error: string) => void): void;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

interface RawMonitor {
  name?: string | null;
  position: { x: number; y: number };
  size: { width: number; height: number };
  scaleFactor: number;
  workArea: { position: { x: number; y: number }; size: { width: number; height: number } };
}

export function createRealZebarPort(): ZebarPort {
  const spawn = createSpawner();
  return {
    createProvider(config) {
      const raw = zebarCreateProvider(
        config as unknown as ProviderConfig,
      ) as unknown as RawProvider;
      return {
        get output() {
          return raw.output;
        },
        get error() {
          return raw.error;
        },
        onOutput: (cb) => {
          raw.onOutput(cb);
        },
        onError: (cb) => {
          raw.onError(cb);
        },
        restart: () => raw.restart(),
        stop: () => raw.stop(),
      };
    },
    async shellExec(program, args = [], options) {
      const out = await zebarShellExec(program, [...args], options);
      return { stdout: out.stdout, stderr: out.stderr, exitCode: out.code };
    },
    shellSpawn: (program, args = [], options) => spawn(program, args, options),
    async kill(pid) {
      await internals().invoke('shell_kill', { pid });
    },
    async write(pid, data) {
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
      await internals().invoke('shell_write', { pid, buffer: Array.from(bytes) });
    },
    async currentMonitor() {
      // Tauri's Window class has no currentMonitor(); the module function is this IPC command.
      const monitor = (await internals().invoke(
        'plugin:window|current_monitor',
        undefined,
      )) as RawMonitor | null;
      if (!monitor) return null;
      return {
        name: monitor.name ?? null,
        position: { x: monitor.position.x, y: monitor.position.y },
        size: { width: monitor.size.width, height: monitor.size.height },
        scaleFactor: monitor.scaleFactor,
        workArea: {
          x: monitor.workArea.position.x,
          y: monitor.workArea.position.y,
          width: monitor.workArea.size.width,
          height: monitor.workArea.size.height,
        },
      };
    },
    startWidgetPreset: (widget, preset, args) => zebarStartWidgetPreset(widget, preset, args),
    startWidget: (name, placement) => zebarStartWidget(name, placement, {}),
    closeSelf: () => currentWidget().close(),
    async setSelfTop(top) {
      const win = currentWidget().tauriWindow as unknown as {
        label: string;
        outerPosition(): Promise<{ x: number; y: number }>;
        outerSize(): Promise<{ width: number; height: number }>;
      };
      const [pos, size] = await Promise.all([win.outerPosition(), win.outerSize()]);
      if (pos.y >= top) return;
      const height = pos.y + size.height - top;
      if (height <= 0) return;
      const setSize = { label: win.label, value: { Physical: { width: size.width, height } } };
      const setPosition = { label: win.label, value: { Physical: { x: pos.x, y: top } } };
      // Twice, like Zebar itself, so a monitor with another scale factor settles on the same rect.
      for (let i = 0; i < 2; i++) {
        await internals().invoke('plugin:window|set_size', setSize);
        await internals().invoke('plugin:window|set_position', setPosition);
      }
    },
    packDir: () => packDirFromHtmlPath(currentWidget().htmlPath),
    packId: () => currentWidget().packId,
    async onFocusChanged(cb) {
      const tauriWindow = currentWidget().tauriWindow as unknown as {
        onFocusChanged(handler: (event: { payload: boolean }) => void): Promise<() => void>;
      };
      return tauriWindow.onFocusChanged(({ payload }) => {
        cb(payload);
      });
    },
  };
}
