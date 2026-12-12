/**
 * Module host (PRD §4.2 #5, §4.4): mounts one `ui` module with an error boundary.
 * `loading` → `active`; a throw/rejection while importing or mounting, or a mount slower than
 * 2 s, → `failed` (chip at 50 % with red alert + tooltip, drawn by `ModuleHost.svelte`) and a retry
 * with backoff 5 s, 30 s, 2 min (then every 2 min). A success resets the ladder.
 */
import type { RegistryEntry } from '../registry/registry';
import { writable } from '../runtime/store';
import { realTimers, type Timers } from '../runtime/timers';
import type { ModuleContext, Readable, UiModule } from '../sdk/types';

export const MOUNT_TIMEOUT_MS = 2000;
export const HOST_RETRY_DELAYS_MS = [5000, 30_000, 120_000] as const;

export interface HostState {
  status: 'loading' | 'active' | 'failed';
  reason?: string;
  /** Text for the failed chip tooltip. */
  tooltip?: string;
}

export interface HostDeps {
  entry: RegistryEntry;
  /** Imports the module (registry `importEntry`). */
  load(): Promise<UiModule>;
  createContext(): { ctx: ModuleContext; dispose(): void };
  log: { info(m: string): void; warn(m: string): void; error(m: string): void };
  timers?: Timers;
}

export interface ModuleHost {
  readonly state: Readable<HostState>;
  start(el: HTMLElement): void;
  destroy(): void;
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function createModuleHost(deps: HostDeps): ModuleHost {
  const timers = deps.timers ?? realTimers;
  const { entry, log } = deps;
  const state = writable<HostState>({ status: 'loading' });

  let el: HTMLElement | null = null;
  let destroyed = false;
  let attempt = 0;
  let generation = 0;
  let retryTimer: unknown = null;
  let current: { module: UiModule; dispose(): void } | null = null;

  const teardown = (target: { module: UiModule; dispose(): void }): void => {
    try {
      target.module.unmount?.();
    } catch (error) {
      log.warn(`host: ${entry.id} unmount threw: ${message(error)}`);
    }
    target.dispose();
  };

  const fail = (reason: string): void => {
    const delay =
      HOST_RETRY_DELAYS_MS[Math.min(attempt, HOST_RETRY_DELAYS_MS.length - 1)] ??
      HOST_RETRY_DELAYS_MS[HOST_RETRY_DELAYS_MS.length - 1]!;
    attempt += 1;
    log.error(`host: ${entry.id} failed: ${reason}; retry in ${String(delay / 1000)} s`);
    state.set({
      status: 'failed',
      reason,
      tooltip: `${entry.id} failed · ${reason} · retry in ${String(delay / 1000)} s`,
    });
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      if (!destroyed) void run();
    }, delay);
  };

  const run = async (): Promise<void> => {
    if (!el) return;
    const target = el;
    const mine = ++generation;
    const stale = (): boolean => destroyed || mine !== generation;
    target.replaceChildren();
    state.set({ status: 'loading' });

    const context = deps.createContext();
    const disposeContext = (): void => {
      context.dispose();
    };
    let module: UiModule | null = null;
    let timer: unknown = null;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = timers.setTimeout(() => {
          reject(new Error(`mount timed out after ${String(MOUNT_TIMEOUT_MS)} ms`));
        }, MOUNT_TIMEOUT_MS);
      });
      const work = (async (): Promise<void> => {
        module = await deps.load();
        await module.mount(target, context.ctx);
      })();
      // A mount that finishes after the timeout must not leak: handled below via `stale`.
      work.catch(() => undefined);
      await Promise.race([work, timeout]);
    } catch (error) {
      if (timer !== null) timers.clearTimeout(timer);
      // A timed-out mount may still be running: unmount what was imported (best effort) so a
      // late success cannot leave listeners or DOM behind, then drop the context.
      const imported = module as UiModule | null;
      if (imported) teardown({ module: imported, dispose: disposeContext });
      else disposeContext();
      target.replaceChildren();
      if (!destroyed) fail(message(error));
      return;
    }
    if (timer !== null) timers.clearTimeout(timer);
    if (stale()) {
      teardown({ module: module as unknown as UiModule, dispose: disposeContext });
      return;
    }
    current = { module: module as unknown as UiModule, dispose: disposeContext };
    attempt = 0;
    state.set({ status: 'active' });
  };

  return {
    state: { subscribe: (fn) => state.subscribe(fn) },
    start(target) {
      if (el || destroyed) return;
      el = target;
      void run();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      generation += 1;
      if (retryTimer !== null) timers.clearTimeout(retryTimer);
      retryTimer = null;
      if (current) teardown(current);
      current = null;
    },
  };
}
