import { mount } from 'svelte';
import { createSubscriber } from 'svelte/reactivity';
import '../styles/tokens.css';
import '../styles/pieces.css';
import '../styles/base.css';
import '../icons/icons.css';
import { createBus } from '../bus/bus';
import { applyDisabled, importEntry, loadRegistry, type RegistryEntry } from '../registry/registry';
import { chipRect } from '../overlays/chip-rect';
import { createOverlayController } from '../overlays/controller';
import { createStageLauncher } from '../overlays/stage';
import { createProviders } from '../runtime/providers';
import { createScheduler } from '../runtime/scheduler';
import { createShell, installUnloadHook } from '../runtime/shell';
import { createVisibility } from '../runtime/visibility';
import { createWindowServices } from '../runtime/window-services';
import type { ZebarPort } from '../runtime/zebar';
import { createZebarFake } from '../runtime/zebar.fake';
import { createModuleContext } from '../slots/context';
import { createModuleHost } from '../slots/host';
import { computeLayout, readLayout, type BarModel } from '../slots/layout';
import { createScriptRunner } from '../slots/script-runner';
import { createStreamRunner } from '../slots/stream-runner';
import { bootSettings } from '../settings/boot';
import Bar from '../ui/Bar.svelte';
import type { BarRuntime } from '../ui/runtime';

const started = performance.now();
const log = {
  info: (m: string) => {
    console.info(`[axi] ${m}`);
  },
  warn: (m: string) => {
    console.warn(`[axi] ${m}`);
  },
  error: (m: string) => {
    console.error(`[axi] ${m}`);
  },
};

/** Zebar injects `__TAURI_INTERNALS__`; without it (e2e, plain browser) use the fake and no modules. */
const hasZebar = '__TAURI_INTERNALS__' in window;

async function createPort(): Promise<ZebarPort> {
  if (!hasZebar) return createZebarFake();
  // Dynamic so the `zebar` package is only evaluated inside a Zebar window.
  const { createRealZebarPort } = await import('../runtime/zebar');
  return createRealZebarPort();
}

function localStorageOrNone(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  return response.json();
}

async function boot(): Promise<void> {
  const port = await createPort();
  const visibility = createVisibility();
  const scheduler = createScheduler({
    visible: visibility.visible,
    onError: (id, error) => {
      log.error(`scheduler: ${id}: ${error instanceof Error ? error.message : String(error)}`);
    },
  });
  const providers = createProviders(port);
  const shell = createShell(port);
  installUnloadHook(shell);
  const services = createWindowServices({ port, shell, log });
  const barId = `bar-${Math.random().toString(36).slice(2, 10)}`;
  const bus = createBus({ from: barId, log });
  // GlazeWM's `currentMonitor` is the one nearest to this widget, `focusedMonitor` the focused one.
  let glazewm: unknown = null;
  providers.get('glazewm').subscribe((value) => {
    glazewm = value;
  });
  // Without GlazeWM data only the bar on the primary monitor (origin 0,0) claims focus.
  let onPrimary = true;
  port
    .currentMonitor()
    .then((m) => {
      if (m) onPrimary = m.position.x === 0 && m.position.y === 0;
    })
    .catch(() => undefined);
  const isFocusedMonitor = (): boolean => {
    const out = glazewm as {
      focusedMonitor?: { id?: unknown };
      currentMonitor?: { id?: unknown };
    } | null;
    const focused = out?.focusedMonitor?.id;
    const current = out?.currentMonitor?.id;
    if (focused === undefined || current === undefined) return onPrimary;
    return focused === current;
  };
  const overlays = createOverlayController({
    barId,
    port,
    bus,
    log,
    chipRect: (moduleId) => chipRect(document, moduleId),
    isFocusedMonitor,
  });
  const detachDismiss = overlays.attachDismiss(document);
  const stage = createStageLauncher({ port, bus, storage: localStorageOrNone(), log });
  let monitorName: string | null = null;
  port
    .currentMonitor()
    .then((m) => {
      monitorName = m?.name ?? null;
    })
    .catch(() => undefined);
  const monitor = (): string | null => monitorName;
  window.addEventListener('pagehide', () => {
    detachDismiss();
    stage.dispose();
    overlays.dispose();
    scheduler.dispose();
    bus.close();
    providers.stopAll();
  });

  const importModule = (url: string): Promise<unknown> => import(/* @vite-ignore */ url);
  const entries: RegistryEntry[] = hasZebar
    ? await loadRegistry({
        fetchJson,
        importModule,
        log,
        // Fetch and dynamic import have different bases once Vite moves this entry into assets/.
        modulesUrl: new URL('../modules/', document.baseURI).href,
      })
    : [];
  const settings = await bootSettings({
    port,
    bus,
    manifests: entries.flatMap((entry) =>
      entry.status === 'resolved' && entry.manifest ? [entry.manifest] : [],
    ),
    log,
    persist: hasZebar,
  });
  const layoutKey = (core: ReturnType<typeof settings.core>): string =>
    JSON.stringify([core.layout, core.disabled]);
  const bootKey = layoutKey(settings.core());
  // Layout and disabled modules change rarely: a reload is enough until live re-layout exists.
  settings.onCoreChange((core) => {
    if (layoutKey(core) !== bootKey) location.reload();
  });
  window.addEventListener('pagehide', () => {
    settings.dispose();
  });
  const core = settings.core();
  const active = applyDisabled(entries, core.disabled);
  const model: BarModel = computeLayout(active, readLayout(core));

  const runtimes: Record<string, BarRuntime> = {};
  for (const placed of [...model.left, ...model.center, ...model.right]) {
    const { entry, kind } = placed;
    const { manifest } = entry;
    if (!manifest) continue;
    try {
      if (kind === 'script') {
        runtimes[entry.id] = {
          view: createScriptRunner({ manifest, scheduler, shell, log }).view,
        };
      } else if (kind === 'stream') {
        // Children are killed by the shell unload hook (installUnloadHook) when the widget goes away.
        runtimes[entry.id] = {
          view: createStreamRunner({ manifest, shell, log }).view,
        };
      } else if (kind === 'ui') {
        runtimes[entry.id] = {
          host: createModuleHost({
            entry,
            load: () => importEntry(entry, { importModule }),
            createContext: () =>
              createModuleContext({
                entry,
                providers,
                shell,
                scheduler,
                visible: visibility.visible,
                log,
                bus,
                overlays,
                stage,
                monitor,
                secrets: services.secrets,
                fetch: services.fetch,
                helperHttp: services.helperHttp,
                toaster: services.toaster,
                settings: settings.module(entry.id),
              }),
            log,
          }),
        };
      }
    } catch (error) {
      log.error(
        `${entry.id}: could not start: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // A reactive read of the controller state: Svelte re-reads `sidebarOpen` when it changes.
  const watchSidebar = createSubscriber((update) => overlays.onChange(update));
  mount(Bar, {
    target: document.getElementById('app')!,
    props: {
      model,
      runtimes,
      get sidebarOpen() {
        watchSidebar();
        return overlays.current()?.kind === 'sidebar';
      },
      onOpenSettings: () => {
        overlays.openSettings().catch((error: unknown) => {
          log.error(
            `settings open failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      },
      onToggleSidebar: () => {
        overlays.toggleSidebar().catch((error: unknown) => {
          log.error(
            `sidebar toggle failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      },
    },
  });
  log.info(`boot ${(performance.now() - started).toFixed(0)} ms`);
}

boot().catch((error: unknown) => {
  log.error(`boot failed: ${error instanceof Error ? error.message : String(error)}`);
  // Never leave the desktop without a bar: draw the logo and empty islands.
  const target = document.getElementById('app')!;
  if (!target.hasChildNodes()) {
    mount(Bar, { target, props: { model: { left: [], center: [], right: [] } } });
  }
});
