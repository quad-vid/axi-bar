// exec/spawn wrappers implementing PRD §6.2.1 on top of ZebarPort.
import { realTimers, type Timers } from './timers';
import type { ZebarPort } from './zebar';

export const POWERSHELL_UTF8_PREFIX = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;';
export const DEFAULT_EXEC_TIMEOUT_MS = 5000;

export class ShellTimeoutError extends Error {
  constructor(
    readonly program: string,
    readonly timeoutMs: number,
  ) {
    super(`${program} timed out after ${String(timeoutMs)} ms`);
    this.name = 'ShellTimeoutError';
  }
}

const POWERSHELL = /(^|[\\/])(powershell|pwsh)(\.exe)?$/i;
const COMMAND_FLAG = /^-(c|command)$/i;

/** PowerShell children must start with UTF-8 output or `ñ`/`Λ` arrive broken (S1). Idempotent. */
export function withPowerShellUtf8(program: string, args: readonly string[]): string[] {
  const out = [...args];
  if (!POWERSHELL.test(program)) return out;
  const flag = out.findIndex((a) => COMMAND_FLAG.test(a));
  const script = flag >= 0 ? out[flag + 1] : undefined;
  if (script !== undefined && !script.startsWith(POWERSHELL_UTF8_PREFIX)) {
    out[flag + 1] = POWERSHELL_UTF8_PREFIX + script;
  }
  return out;
}

/** `onStdout` delivers lines with their `\r\n` (S1). */
const stripEol = (line: string): string => line.replace(/\r?\n$|\r$/, '');

export interface ExecOptions {
  cwd?: string;
  /** Default 5000. */
  timeoutMs?: number;
}

export interface ExecOutput {
  stdout: string;
  stderr: string;
  /** `-1` when the child ended without an exit code (killed by a signal). */
  code: number;
}

export interface SpawnOptions {
  cwd?: string;
  onLine: (line: string) => void;
  onStderr?: (line: string) => void;
  onExit?: (code: number | null) => void;
}

export interface ChildHandle {
  readonly pid: number;
  /** Resolves `false` when the IPC failed (e.g. the child is already gone). */
  kill(): Promise<boolean>;
  write(data: string | Uint8Array): Promise<void>;
}

export interface Shell {
  exec(program: string, args?: readonly string[], options?: ExecOptions): Promise<ExecOutput>;
  spawn(program: string, args: readonly string[], options: SpawnOptions): Promise<ChildHandle>;
  /** Pids of children that are still alive. */
  tracked(): number[];
  killAll(): Promise<void>;
}

export function createShell(port: ZebarPort, timers: Timers = realTimers): Shell {
  const alive = new Set<number>();

  const kill = async (pid: number): Promise<boolean> => {
    try {
      await port.kill(pid);
      alive.delete(pid);
      return true;
    } catch {
      return false;
    }
  };

  const start = async (
    program: string,
    args: readonly string[],
    options: SpawnOptions,
  ): Promise<ChildHandle> => {
    const proc = await port.shellSpawn(
      program,
      withPowerShellUtf8(program, args),
      options.cwd === undefined ? undefined : { cwd: options.cwd },
    );
    alive.add(proc.pid);
    proc.onStdout((line) => {
      options.onLine(stripEol(line));
    });
    proc.onStderr((line) => {
      options.onStderr?.(stripEol(line));
    });
    proc.onExit((status) => {
      alive.delete(proc.pid);
      options.onExit?.(status.code);
    });
    return {
      pid: proc.pid,
      kill: () => kill(proc.pid),
      write: (data) => port.write(proc.pid, data),
    };
  };

  return {
    spawn: start,
    tracked: () => [...alive],
    async killAll() {
      const pids = [...alive];
      alive.clear();
      await Promise.all(pids.map((pid) => port.kill(pid).catch(() => undefined)));
    },
    exec(program, args = [], options = {}) {
      const timeoutMs = options.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS;
      return new Promise<ExecOutput>((resolve, reject) => {
        const stdout: string[] = [];
        const stderr: string[] = [];
        let settled = false;
        let handle: ChildHandle | null = null;
        let timer: unknown = null;
        const finish = (): void => {
          settled = true;
          if (timer !== null) timers.clearTimeout(timer);
        };
        const spawnOptions: SpawnOptions = {
          onLine: (line) => stdout.push(line),
          onStderr: (line) => stderr.push(line),
          onExit: (code) => {
            if (settled) return;
            finish();
            resolve({ stdout: stdout.join('\n'), stderr: stderr.join('\n'), code: code ?? -1 });
          },
        };
        if (options.cwd !== undefined) spawnOptions.cwd = options.cwd;
        timer = timers.setTimeout(() => {
          if (settled) return;
          finish();
          reject(new ShellTimeoutError(program, timeoutMs));
          void handle?.kill();
        }, timeoutMs);
        start(program, args, spawnOptions).then(
          (child) => {
            handle = child;
            // The timeout may have fired while the spawn was pending.
            if (settled && !alive.has(child.pid)) return;
            if (settled) void child.kill();
          },
          (error: unknown) => {
            if (settled) return;
            finish();
            reject(error instanceof Error ? error : new Error(String(error)));
          },
        );
      });
    },
  };
}

/** Kills tracked children when the widget goes away; zebar does not (S1). Returns the remover. */
export function installUnloadHook(shell: Shell, target: EventTarget = window): () => void {
  const handler = (): void => {
    void shell.killAll();
  };
  target.addEventListener('pagehide', handler);
  target.addEventListener('beforeunload', handler);
  return () => {
    target.removeEventListener('pagehide', handler);
    target.removeEventListener('beforeunload', handler);
  };
}
