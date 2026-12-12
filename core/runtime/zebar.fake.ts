// Typed fake of the Zebar API surface axi-bar uses. Implements the same `ZebarPort` as the real
// adapter (zebar.ts); unit tests and e2e use this one.
import type {
  MonitorInfo,
  ProviderConfigLike,
  ProviderHandle,
  ShellExecResult,
  ShellExit,
  ShellOptions,
  SpawnedProcess,
  WidgetPlacement,
  ZebarPort,
} from './zebar';

export type { ShellExecResult } from './zebar';

export interface FakeStore<T> {
  readonly value: T;
  subscribe(listener: (value: T) => void): () => void;
  /** Test helper: replace the value and notify subscribers. */
  set(value: T): void;
}

export type ProviderConfigs = Record<string, Record<string, unknown>>;

export interface ProviderGroup {
  readonly stores: Readonly<Record<string, FakeStore<unknown>>>;
}

export interface ShellExecCall {
  program: string;
  args: readonly string[];
  options?: ShellOptions | undefined;
}

/** A provider created through `createProvider`, controllable from tests. */
export interface FakeProvider extends ProviderHandle {
  readonly config: ProviderConfigLike;
  readonly stopped: boolean;
  readonly restarts: number;
  /** Test helper: emit an output (clears the error). */
  emitOutput(output: unknown): void;
  /** Test helper: emit an error (output becomes null). */
  emitError(message: string): void;
  /** Make the next `restart()` calls reject. */
  failRestarts(failing: boolean): void;
}

/** A process created through `shellSpawn`. Events emitted before a handler registers are replayed. */
export interface FakeProcess extends SpawnedProcess {
  readonly program: string;
  readonly args: readonly string[];
  readonly options?: ShellOptions | undefined;
  readonly killed: boolean;
  readonly exited: boolean;
  /** Everything written through `write(pid, …)`. */
  readonly written: readonly (string | Uint8Array)[];
  emitStdout(line: string): void;
  emitStderr(line: string): void;
  exit(code: number | null, signal?: number | null): void;
}

/** Scripted behaviour for the next `shellSpawn`; without one the process stays alive until the test ends it. */
export interface SpawnScript {
  stdout?: readonly string[];
  stderr?: readonly string[];
  /** When set the process exits with this code right after emitting its lines. */
  code?: number | null;
  /** Reject `shellSpawn` itself. */
  error?: string;
}

export function createStore<T>(initial: T): FakeStore<T> {
  let current = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get value() {
      return current;
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(current);
      return () => listeners.delete(listener);
    },
    set(value) {
      current = value;
      listeners.forEach((l) => {
        l(value);
      });
    },
  };
}

export interface ZebarFake extends ZebarPort {
  createProviderGroup(configs: ProviderConfigs): ProviderGroup;
  shellExec(
    program: string,
    args?: readonly string[],
    options?: ShellOptions,
  ): Promise<ShellExecResult>;
  /** Every shellExec call, in order. */
  readonly calls: readonly ShellExecCall[];
  /** Queue the result of the next shellExec call. */
  queueShellResult(result: Partial<ShellExecResult>): void;
  /** Providers created so far, in order. */
  readonly providers: readonly FakeProvider[];
  /** Make `createProvider` throw for the next call. */
  failNextCreateProvider(message: string): void;
  /** Processes spawned so far, in order. */
  readonly spawned: readonly FakeProcess[];
  queueSpawn(script: SpawnScript): void;
  /** Pids passed to `kill`, in order. */
  readonly killed: readonly number[];
  /** Make `kill` reject (e.g. the process is already gone). */
  failKill(failing: boolean): void;
  setMonitor(monitor: MonitorInfo | null): void;
  /** Values passed to `setSelfTop`, in order. */
  readonly selfTops: readonly number[];
  /** Make the next `setSelfTop` reject with this message. */
  failSetSelfTop(message: string): void;
  /** Calls to `startWidgetPreset`. */
  readonly presets: readonly { widget: string; preset: string; packId?: string | undefined }[];
  /** Calls to `startWidget`, in order. */
  readonly widgets: readonly { name: string; placement: WidgetPlacement }[];
  /** Number of `closeSelf` calls. */
  readonly closed: number;
  /** Test helper: notify every registered focus callback. */
  emitFocus(focused: boolean): void;
}

function createFakeProvider(config: ProviderConfigLike): FakeProvider {
  const outputCbs: ((o: unknown) => void)[] = [];
  const errorCbs: ((e: string) => void)[] = [];
  let output: unknown = null;
  let error: string | null = null;
  let stopped = false;
  let restarts = 0;
  let failing = false;
  return {
    config,
    get output() {
      return output;
    },
    get error() {
      return error;
    },
    get stopped() {
      return stopped;
    },
    get restarts() {
      return restarts;
    },
    onOutput: (cb) => outputCbs.push(cb),
    onError: (cb) => errorCbs.push(cb),
    restart() {
      restarts += 1;
      return failing ? Promise.reject(new Error('restart failed')) : Promise.resolve();
    },
    stop() {
      stopped = true;
      return Promise.resolve();
    },
    emitOutput(value) {
      output = value;
      error = null;
      outputCbs.forEach((cb) => {
        cb(value);
      });
    },
    emitError(message) {
      output = null;
      error = message;
      errorCbs.forEach((cb) => {
        cb(message);
      });
    },
    failRestarts(value) {
      failing = value;
    },
  };
}

let nextPid = 1000;

function createFakeProcess(
  program: string,
  args: readonly string[],
  options: ShellOptions | undefined,
): FakeProcess & { markKilled(): void } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  let exitStatus: ShellExit | null = null;
  const stdoutCbs: ((l: string) => void)[] = [];
  const stderrCbs: ((l: string) => void)[] = [];
  const exitCbs: ((s: ShellExit) => void)[] = [];
  let killed = false;
  const written: (string | Uint8Array)[] = [];
  nextPid += 1;
  const proc: FakeProcess & { markKilled(): void } = {
    pid: nextPid,
    program,
    args,
    options,
    written,
    get killed() {
      return killed;
    },
    get exited() {
      return exitStatus !== null;
    },
    onStdout(cb) {
      stdout.forEach(cb);
      stdoutCbs.push(cb);
    },
    onStderr(cb) {
      stderr.forEach(cb);
      stderrCbs.push(cb);
    },
    onExit(cb) {
      if (exitStatus) cb(exitStatus);
      exitCbs.push(cb);
    },
    emitStdout(line) {
      stdout.push(line);
      stdoutCbs.forEach((cb) => {
        cb(line);
      });
    },
    emitStderr(line) {
      stderr.push(line);
      stderrCbs.forEach((cb) => {
        cb(line);
      });
    },
    exit(code, signal = null) {
      if (exitStatus) return;
      exitStatus = { code, signal };
      const status = exitStatus;
      exitCbs.forEach((cb) => {
        cb(status);
      });
    },
    markKilled() {
      killed = true;
    },
  };
  return proc;
}

export function createZebarFake(): ZebarFake {
  const calls: ShellExecCall[] = [];
  const queue: ShellExecResult[] = [];
  const providers: FakeProvider[] = [];
  const spawned: (FakeProcess & { markKilled(): void })[] = [];
  const scripts: SpawnScript[] = [];
  const killed: number[] = [];
  const presets: { widget: string; preset: string; packId?: string | undefined }[] = [];
  const widgets: { name: string; placement: WidgetPlacement }[] = [];
  const focusCbs = new Set<(focused: boolean) => void>();
  let closed = 0;
  let createError: string | null = null;
  let killFails = false;
  let monitor: MonitorInfo | null = null;
  const selfTops: number[] = [];
  let selfTopError: string | null = null;
  return {
    selfTops,
    failSetSelfTop(message) {
      selfTopError = message;
    },
    setSelfTop(top) {
      if (selfTopError !== null) {
        const message = selfTopError;
        selfTopError = null;
        return Promise.reject(new Error(message));
      }
      selfTops.push(top);
      return Promise.resolve();
    },
    calls,
    providers,
    spawned,
    killed,
    presets,
    widgets,
    get closed() {
      return closed;
    },
    createProvider(config) {
      if (createError !== null) {
        const message = createError;
        createError = null;
        throw new Error(message);
      }
      const provider = createFakeProvider(config);
      providers.push(provider);
      return provider;
    },
    failNextCreateProvider(message) {
      createError = message;
    },
    createProviderGroup(configs) {
      const stores: Record<string, FakeStore<unknown>> = {};
      for (const name of Object.keys(configs)) {
        stores[name] = createStore<unknown>(null);
      }
      return { stores };
    },
    shellExec(program, args = [], options) {
      calls.push({ program, args, options });
      return Promise.resolve(queue.shift() ?? { stdout: '', stderr: '', exitCode: 0 });
    },
    queueShellResult(result) {
      queue.push({ stdout: '', stderr: '', exitCode: 0, ...result });
    },
    shellSpawn(program, args = [], options) {
      const script = scripts.shift();
      if (script?.error !== undefined) return Promise.reject(new Error(script.error));
      const proc = createFakeProcess(program, args, options);
      spawned.push(proc);
      script?.stdout?.forEach((line) => {
        proc.emitStdout(line);
      });
      script?.stderr?.forEach((line) => {
        proc.emitStderr(line);
      });
      if (script?.code !== undefined) proc.exit(script.code);
      return Promise.resolve(proc);
    },
    queueSpawn(script) {
      scripts.push(script);
    },
    kill(pid) {
      killed.push(pid);
      if (killFails) return Promise.reject(new Error('kill failed'));
      const proc = spawned.find((p) => p.pid === pid);
      proc?.markKilled();
      proc?.exit(null, 9);
      return Promise.resolve();
    },
    failKill(failing) {
      killFails = failing;
    },
    write(pid, data) {
      const proc = spawned.find((p) => p.pid === pid);
      if (!proc) return Promise.reject(new Error(`no such pid ${String(pid)}`));
      (proc.written as (string | Uint8Array)[]).push(data);
      return Promise.resolve();
    },
    currentMonitor() {
      return Promise.resolve(monitor);
    },
    setMonitor(value) {
      monitor = value;
    },
    startWidgetPreset(widget, preset, args) {
      presets.push({ widget, preset, packId: args?.packId });
      return Promise.resolve();
    },
    startWidget(name, placement) {
      widgets.push({ name, placement });
      return Promise.resolve();
    },
    packDir: () => 'C:\\fake\\axi-bar',
    packId: () => 'axi-bar',
    closeSelf() {
      closed += 1;
      return Promise.resolve();
    },
    onFocusChanged(cb) {
      focusCbs.add(cb);
      return Promise.resolve(() => {
        focusCbs.delete(cb);
      });
    },
    emitFocus(focused) {
      [...focusCbs].forEach((cb) => {
        cb(focused);
      });
    },
  };
}
