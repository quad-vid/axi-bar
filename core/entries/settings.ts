import { mount } from 'svelte';
import '../styles/tokens.css';
import '../styles/pieces.css';
import '../styles/base.css';
import '../styles/settings.css';
import '../icons/icons.css';
import { createBus } from '../bus/bus';
import { bootOverlayWindow } from '../overlays/window';
import { OVERLAY_TOPICS } from '../overlays/protocol';
import { loadRegistry, type RegistryEntry } from '../registry/registry';
import type { ZebarPort } from '../runtime/zebar';
import { createZebarFake } from '../runtime/zebar.fake';
import { bootSettings } from '../settings/boot';
import SettingsApp from '../settings-ui/SettingsApp.svelte';
import { moduleRows } from '../settings-ui/modules';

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
  const bus = createBus({ from: `settings-${Math.random().toString(36).slice(2, 10)}`, log });
  window.addEventListener('pagehide', () => {
    bus.close();
  });

  const render = async (_show: unknown, target: HTMLElement): Promise<void> => {
    // Without Zebar (e2e, plain browser) the registry is still read: the window is a viewer.
    let entries: RegistryEntry[] = [];
    try {
      entries = await loadRegistry({
        fetchJson,
        importModule: (url) => import(/* @vite-ignore */ url),
        log,
        modulesUrl: new URL('../modules/', document.baseURI).href,
      });
    } catch (error) {
      log.error(
        `settings: registry failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const manifests = entries.flatMap((entry) =>
      entry.status === 'resolved' && entry.manifest ? [entry.manifest] : [],
    );
    const service = await bootSettings({ port, bus, manifests, log, persist: hasZebar });
    window.addEventListener('pagehide', () => {
      service.dispose();
    });
    const close = (): void => {
      bus.emit(OVERLAY_TOPICS.settingsClose, {});
    };
    mount(SettingsApp, {
      target,
      props: {
        service,
        entries,
        rows: moduleRows(entries, service.core()),
        manifests,
        onClose: close,
      },
    });
  };

  await bootOverlayWindow({ kind: 'settings', doc: document, port, bus, log, render });
}

boot().catch((error: unknown) => {
  log.error(`settings boot failed: ${error instanceof Error ? error.message : String(error)}`);
});
