// Per-window runtime shared by the panel and sidebar windows. Every Zebar window is its own web
// page: nothing here is shared with the bar, so each window builds its own copy.
import type { ZebarPort } from './zebar';
import { createProviders, type Providers } from './providers';
import { createScheduler, type Scheduler } from './scheduler';
import { createShell, installUnloadHook, type Shell } from './shell';
import { createVisibility, type Visibility } from './visibility';
import { createWindowServices, type WindowServices } from './window-services';

export interface WindowRuntimeOptions {
  port: ZebarPort;
  log: { info(message: string): void; warn(message: string): void; error(message: string): void };
  /** Where `pagehide` / `beforeunload` arrive. Defaults to `window`. */
  target?: EventTarget;
  doc?: Document;
}

export interface WindowRuntime {
  readonly visibility: Visibility;
  readonly scheduler: Scheduler;
  readonly providers: Providers;
  readonly shell: Shell;
  /** One secret store and one toast limiter for this window. */
  readonly services: WindowServices;
  /** Stops timers, provider subscriptions and children. Idempotent; also runs on `pagehide`. */
  dispose(): void;
}

export function createWindowRuntime(options: WindowRuntimeOptions): WindowRuntime {
  const { port, log } = options;
  const target = options.target ?? window;
  const visibility = createVisibility(options.doc ?? document);
  const scheduler = createScheduler({
    visible: visibility.visible,
    onError: (id, error) => {
      log.error(`scheduler: ${id}: ${error instanceof Error ? error.message : String(error)}`);
    },
  });
  const providers = createProviders(port);
  const shell = createShell(port);
  const services = createWindowServices({ port, shell, log });
  const removeUnloadHook = installUnloadHook(shell, target);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    target.removeEventListener('pagehide', dispose);
    removeUnloadHook();
    void shell.killAll();
    scheduler.dispose();
    providers.stopAll();
    visibility.dispose();
  };
  target.addEventListener('pagehide', dispose);

  return { visibility, scheduler, providers, shell, services, dispose };
}
