import '../styles/tokens.css';
import '../styles/pieces.css';
import '../styles/base.css';
import '../icons/icons.css';
import { createBus } from '../bus/bus';
import { bootOverlayWindow } from '../overlays/window';
import { OVERLAY_TOPICS } from '../overlays/protocol';
import { createStageLauncher } from '../overlays/stage';
import { createPanelRenderer } from '../overlays/panel-render';
import { loadRegistry, type RegistryEntry } from '../registry/registry';
import { createWindowRuntime } from '../runtime/window-runtime';
import { bootSettings } from '../settings/boot';
import type { SettingsService } from '../settings/service';
import { createModuleContext } from '../slots/context';
import type { ZebarPort } from '../runtime/zebar';
import { createZebarFake } from '../runtime/zebar.fake';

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

const hasZebar = '__TAURI_INTERNALS__' in window;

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

async function createPort(): Promise<ZebarPort> {
  if (!hasZebar) return createZebarFake();
  const { createRealZebarPort } = await import('../runtime/zebar');
  return createRealZebarPort();
}

async function boot(): Promise<void> {
  const port = await createPort();
  const bus = createBus({ from: `panel-${Math.random().toString(36).slice(2, 10)}`, log });
  // This window's own providers, scheduler, shell and visibility (nothing is shared with the bar).
  const runtime = createWindowRuntime({ port, log });
  const stage = createStageLauncher({ port, bus, storage: localStorageOrNone(), log });
  let monitorName: string | null = null;
  port
    .currentMonitor()
    .then((m) => {
      monitorName = m?.name ?? null;
    })
    .catch(() => undefined);
  const monitor = (): string | null => monitorName;
  const close = (): void => {
    bus.emit(OVERLAY_TOPICS.panelClose, {});
  };

  const loadRegistryOnce = async (): Promise<RegistryEntry[]> =>
    loadRegistry({
      fetchJson,
      importModule: (url) => import(/* @vite-ignore */ url),
      log,
      modulesUrl: new URL('../modules/', document.baseURI).href,
    });

  // Settings boot lazily on the first render, once.
  let settingsReady: Promise<SettingsService> | undefined;
  const bootOnce = (entries: RegistryEntry[]): Promise<SettingsService> => {
    settingsReady ??= bootSettings({
      port,
      bus,
      manifests: entries.flatMap((entry) =>
        entry.status === 'resolved' && entry.manifest ? [entry.manifest] : [],
      ),
      log,
      persist: hasZebar,
    }).then((settings) => {
      window.addEventListener('pagehide', () => {
        settings.dispose();
      });
      return settings;
    });
    return settingsReady;
  };

  let entries: RegistryEntry[] = [];
  const renderer = createPanelRenderer({
    loadEntry: async (moduleId) => {
      entries = await loadRegistryOnce();
      return entries.find((e) => e.id === moduleId);
    },
    importPanel: (url) => import(/* @vite-ignore */ url),
    createContext: async (entry, overlays) => {
      const settings = await bootOnce(entries);
      return createModuleContext({
        entry,
        where: 'panel',
        providers: runtime.providers,
        shell: runtime.shell,
        scheduler: runtime.scheduler,
        visible: runtime.visibility.visible,
        log,
        bus,
        overlays,
        stage,
        monitor,
        secrets: runtime.services.secrets,
        fetch: runtime.services.fetch,
        helperHttp: runtime.services.helperHttp,
        toaster: runtime.services.toaster,
        settings: settings.module(entry.id),
      });
    },
    close,
    log,
  });
  window.addEventListener('pagehide', () => {
    renderer.dispose();
    stage.dispose();
    bus.close();
  });

  await bootOverlayWindow({
    kind: 'panel',
    doc: document,
    port,
    bus,
    log,
    render: (show, target) => renderer.render(show, target),
  });
}

boot().catch((error: unknown) => {
  log.error(`panel boot failed: ${error instanceof Error ? error.message : String(error)}`);
});
