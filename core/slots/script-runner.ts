/**
 * Runs a validated `script` manifest (PRD §6, §6.2): scheduler (global queue, max 2, never two runs
 * of one module) → `shell.exec` with `timeoutMs` (default 5000) → `parseOutput` → `Readable<ItemView>`.
 *
 * Failure policy: timeout, spawn error, exit code != 0, invalid JSON or out-of-contract output all keep
 * the last valid view, switch it to `muted` and log an error. The next good run recovers.
 */
import { DEFAULT_EXEC_TIMEOUT_MS, ShellTimeoutError, type Shell } from '../runtime/shell';
import type { Scheduler } from '../runtime/scheduler';
import { writable } from '../runtime/store';
import type { Manifest, Readable } from '../sdk/types';
import { initialView, mutedView, parseOutput, type ItemView } from './output';

export interface ScriptRunnerLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface ScriptRunnerDeps {
  manifest: Manifest;
  scheduler: Scheduler;
  shell: Shell;
  log: ScriptRunnerLog;
}

export interface ScriptRunner {
  readonly view: Readable<ItemView>;
  stop(): void;
}

export function createScriptRunner(deps: ScriptRunnerDeps): ScriptRunner {
  const { manifest, scheduler, shell, log } = deps;
  const { command } = manifest;
  if (manifest.kind !== 'script') {
    throw new Error(
      `module "${manifest.id}": script runner needs kind "script", got "${manifest.kind}"`,
    );
  }
  if (!command) throw new Error(`module "${manifest.id}": script module without command`);

  const prefix = `[${manifest.id}]`;
  const store = writable<ItemView>(initialView(manifest.icon));
  let last: ItemView | null = null;

  const fail = (reason: string): void => {
    log.error(`${prefix} ${reason}`);
    store.set(mutedView(last ?? store.get()));
  };

  const run = async (): Promise<void> => {
    let result;
    try {
      result = await shell.exec(command.program, command.args, {
        timeoutMs: command.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS,
        ...(command.cwd === undefined ? {} : { cwd: command.cwd }),
      });
    } catch (error) {
      fail(
        error instanceof ShellTimeoutError
          ? `${command.program} timed out after ${String(error.timeoutMs)} ms`
          : `could not run ${command.program}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    if (result.code !== 0) {
      const detail = result.stderr.trim();
      fail(
        `${command.program} failed with exit code ${String(result.code)}${detail ? `: ${detail}` : ''}`,
      );
      return;
    }
    const parsed = parseOutput(result.stdout, command, {
      warn: (message) => {
        log.warn(`${prefix} ${message}`);
      },
    });
    if (!parsed.ok) {
      fail(parsed.error);
      return;
    }
    last = parsed.view;
    store.set(parsed.view);
  };

  const cancel = scheduler.run(manifest.id, command.interval ?? 1000, run);
  return {
    view: { subscribe: (fn) => store.subscribe(fn) },
    stop: cancel,
  };
}
