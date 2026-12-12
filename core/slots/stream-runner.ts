/**
 * Runs a validated `stream` manifest (PRD §6, §6.2): one long-lived child started with
 * `shell.spawn`; every stdout line is one update, parsed exactly like a `script` output
 * (`parseOutput` with the same command, so `output: text` and `map` apply per line).
 *
 * Line framing: Zebar already delivers stdout as complete lines (a partial line accumulates on the
 * Zebar side until its newline arrives), so this runner does not buffer. It only enforces the
 * 64 KB limit per line.
 *
 * Rules:
 * - An empty line (after trimming) is a heartbeat: ignored, no state change.
 * - An invalid or oversized line keeps the last valid view, switches it to `muted` and logs an
 *   error (same failure policy as the script runner). A later good line recovers.
 * - stderr lines are logged as warnings.
 * - Process exit (any code) or spawn failure mutes the view, logs, and relaunches after 1 s, 5 s,
 *   30 s, then every 2 min. The backoff returns to 1 s when a process exits after having been alive
 *   for at least 60 s since its first valid line (a process that only printed garbage, or died
 *   sooner, keeps climbing).
 * - `stop()` cancels a pending relaunch and kills the child; nothing is scheduled afterwards.
 *
 * Stream modules do not use the scheduler queue: there is a single long-lived process.
 */
import type { Shell } from '../runtime/shell';
import { realTimers, type Timers } from '../runtime/timers';
import { writable } from '../runtime/store';
import type { Manifest, Readable } from '../sdk/types';
import { initialView, mutedView, parseOutput, type ItemView } from './output';
import type { ScriptRunnerLog } from './script-runner';

/** Longest accepted stdout line (PRD §6.2), in characters. */
export const MAX_LINE_LENGTH = 65536;
/** Relaunch delays; the last one repeats. */
export const RELAUNCH_BACKOFF_MS: readonly number[] = [1000, 5000, 30_000, 120_000];
/** A process that lived this long after its first valid line resets the backoff. */
export const HEALTHY_AFTER_MS = 60_000;

export interface StreamRunnerDeps {
  manifest: Manifest;
  shell: Shell;
  log: ScriptRunnerLog;
  timers?: Timers;
}

export interface StreamRunner {
  readonly view: Readable<ItemView>;
  stop(): void;
}

export function createStreamRunner(deps: StreamRunnerDeps): StreamRunner {
  const { manifest, shell, log } = deps;
  const timers = deps.timers ?? realTimers;
  const { command } = manifest;
  if (manifest.kind !== 'stream') {
    throw new Error(
      `module "${manifest.id}": stream runner needs kind "stream", got "${manifest.kind}"`,
    );
  }
  if (!command) throw new Error(`module "${manifest.id}": stream module without command`);

  const prefix = `[${manifest.id}]`;
  const store = writable<ItemView>(initialView(manifest.icon));
  let last: ItemView | null = null;
  let stopped = false;
  let attempt = 0;
  let relaunch: unknown = null;
  let child: { kill(): Promise<boolean> } | null = null;

  const fail = (reason: string): void => {
    log.error(`${prefix} ${reason}`);
    store.set(mutedView(last ?? store.get()));
  };

  const scheduleRelaunch = (): void => {
    const delay = RELAUNCH_BACKOFF_MS[Math.min(attempt, RELAUNCH_BACKOFF_MS.length - 1)]!;
    attempt += 1;
    log.info(`${prefix} relaunching ${command.program} in ${String(delay)} ms`);
    relaunch = timers.setTimeout(() => {
      relaunch = null;
      launch();
    }, delay);
  };

  const launch = (): void => {
    if (stopped) return;
    let healthySince: number | null = null;
    let ended = false;

    const onLine = (line: string): void => {
      if (stopped || ended) return;
      if (line.length > MAX_LINE_LENGTH) {
        fail(
          `line of ${String(line.length)} characters dropped (limit ${String(MAX_LINE_LENGTH)})`,
        );
        return;
      }
      if (line.trim() === '') return; // heartbeat
      const parsed = parseOutput(line, command, {
        warn: (message) => {
          log.warn(`${prefix} ${message}`);
        },
      });
      if (!parsed.ok) {
        fail(parsed.error);
        return;
      }
      healthySince ??= timers.now();
      last = parsed.view;
      store.set(parsed.view);
    };

    const onExit = (code: number | null): void => {
      if (stopped || ended) return;
      ended = true;
      child = null;
      if (healthySince !== null && timers.now() - healthySince >= HEALTHY_AFTER_MS) attempt = 0;
      fail(`${command.program} exited with code ${code === null ? 'none' : String(code)}`);
      scheduleRelaunch();
    };

    shell
      .spawn(command.program, command.args, {
        ...(command.cwd === undefined ? {} : { cwd: command.cwd }),
        onLine,
        onStderr: (line) => {
          if (!stopped) log.warn(`${prefix} stderr: ${line}`);
        },
        onExit,
      })
      .then(
        (handle) => {
          if (stopped) {
            handle.kill().catch(() => undefined);
          } else if (!ended) {
            child = handle;
          }
        },
        (error: unknown) => {
          if (stopped || ended) return;
          ended = true;
          fail(
            `could not run ${command.program}: ${error instanceof Error ? error.message : String(error)}`,
          );
          scheduleRelaunch();
        },
      );
  };

  launch();

  return {
    view: { subscribe: (fn) => store.subscribe(fn) },
    stop() {
      if (stopped) return;
      stopped = true;
      if (relaunch !== null) timers.clearTimeout(relaunch);
      relaunch = null;
      const handle = child;
      child = null;
      handle?.kill().catch(() => undefined);
    },
  };
}
