import '../styles/tokens.css';
import { createBus } from '../bus/bus';
import { attachStageWindow } from '../overlays/stage';
import { applyDisabled, loadRegistry, type RegistryEntry } from '../registry/registry';
import { createWindowRuntime } from '../runtime/window-runtime';
import type { ZebarPort } from '../runtime/zebar';
import { createZebarFake } from '../runtime/zebar.fake';
import { bootSettings } from '../settings/boot';
import { createModuleContext } from '../slots/context';
import type { MountCleanup, StageModule } from '../sdk/types';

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

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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

function isStageModule(value: unknown): value is StageModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { mountStage?: unknown }).mountStage === 'function'
  );
}

async function boot(): Promise<void> {
  const port = await createPort();
  const bus = createBus({ from: `stage-${Math.random().toString(36).slice(2, 10)}`, log });
  // Which monitor this stage covers: the launcher placed it there by name.
  const monitorName = (await port.currentMonitor().catch(() => null))?.name ?? null;
  const detach = attachStageWindow({ bus, port, monitor: monitorName });
  const runtime = createWindowRuntime({ port, log });
  const cleanups: (() => void)[] = [];
  window.addEventListener('pagehide', () => {
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup();
      } catch (error) {
        log.error(`stage: cleanup failed: ${errorMessage(error)}`);
      }
    }
    detach();
    bus.close();
  });

  const entries: RegistryEntry[] = hasZebar
    ? await loadRegistry({
        fetchJson,
        importModule: (url) => import(/* @vite-ignore */ url),
        log,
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
  cleanups.push(() => {
    settings.dispose();
  });
  const disabledKey = JSON.stringify(settings.core().disabled);
  settings.onCoreChange((core) => {
    if (JSON.stringify(core.disabled) !== disabledKey) location.reload();
  });

  const staged = applyDisabled(entries, settings.core().disabled).filter(
    (entry) => entry.status === 'resolved' && entry.manifest?.stage !== undefined,
  );
  if (staged.length === 0) {
    log.info('stage: no enabled module has a stage entry, closing');
    if (hasZebar) await port.closeSelf();
    return;
  }

  const root = document.getElementById('app') ?? document.body;
  const stage = {
    open: () => Promise.resolve(),
    close: () => {
      port.closeSelf().catch(() => undefined);
    },
  };
  for (const entry of staged) {
    const layer = document.createElement('div');
    layer.setAttribute('data-axi-stage-layer', entry.id);
    root.append(layer);
    try {
      const url = new URL(entry.manifest?.stage ?? '', entry.baseUrl).href;
      const loaded: unknown = await import(/* @vite-ignore */ url);
      if (!isStageModule(loaded)) throw new Error('the stage entry exports no mountStage');
      const handle = createModuleContext({
        entry,
        where: 'stage',
        providers: runtime.providers,
        shell: runtime.shell,
        scheduler: runtime.scheduler,
        visible: runtime.visibility.visible,
        log,
        bus,
        stage,
        monitor: () => monitorName,
        secrets: runtime.services.secrets,
        fetch: runtime.services.fetch,
        helperHttp: runtime.services.helperHttp,
        toaster: runtime.services.toaster,
        settings: settings.module(entry.id),
      });
      const cleanup: void | MountCleanup = await loaded.mountStage(layer, handle.ctx);
      cleanups.push(() => {
        if (typeof cleanup === 'function') cleanup();
        handle.dispose();
      });
    } catch (error) {
      log.error(`stage: ${entry.id} failed: ${errorMessage(error)}`);
      layer.remove();
    }
  }
}

boot().catch((error: unknown) => {
  log.error(`stage boot failed: ${errorMessage(error)}`);
});
