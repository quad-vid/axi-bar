import '../styles/tokens.css';
import '../styles/pieces.css';
import '../styles/base.css';
import '../styles/sections.css';
import '../icons/icons.css';
import { createBus } from '../bus/bus';
import { fitSidebarBelowBar, markSidebarPage, reserveSidebarSpace } from '../overlays/sidebar-page';
import {
  buildSidebarShell,
  clearSkeleton,
  paintSkeleton,
  readSidebarLayout,
  writeSidebarLayout,
  type SidebarLayoutEntry,
} from '../overlays/sidebar-shell';
import { bootOverlayWindow } from '../overlays/window';
import { OVERLAY_TOPICS, type OverlayShow } from '../overlays/protocol';
import { createStageLauncher } from '../overlays/stage';
import {
  arrangeSections,
  mountSections,
  type ArrangedSection,
  type SectionItem,
  type SectionsController,
} from '../overlays/sections';
import { applyDisabled, loadRegistry, type RegistryEntry } from '../registry/registry';
import type { CoreSettings } from '../settings/document';
import type { ZebarPort } from '../runtime/zebar';
import { createZebarFake } from '../runtime/zebar.fake';
import { bootSettings } from '../settings/boot';
import { createWindowRuntime } from '../runtime/window-runtime';
import { createModuleContext } from '../slots/context';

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

/** Show the shell even if moving the window below the bar never settles. */
const REVEAL_FALLBACK_MS = 600;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function storage(): Storage | undefined {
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
  markSidebarPage(document);
  const bus = createBus({ from: `sidebar-${Math.random().toString(36).slice(2, 10)}`, log });
  // Frame first, from nothing but the last session's layout: no Zebar, registry or settings yet.
  const shell = buildSidebarShell({
    doc: document,
    // The bus also delivers locally, so this window's own close handler runs (window.ts).
    onClose: () => {
      bus.emit(OVERLAY_TOPICS.sidebarClose, {});
    },
    onOpenSettings: () => {
      bus.emit(OVERLAY_TOPICS.settingsOpen, {});
    },
  });
  paintSkeleton(shell.list, readSidebarLayout(storage()));
  const revealTimer = window.setTimeout(shell.reveal, REVEAL_FALLBACK_MS);
  const reveal = (): void => {
    window.clearTimeout(revealTimer);
    shell.reveal();
  };

  const port = await createPort();
  if (hasZebar) {
    const fitted = fitSidebarBelowBar({ port, log });
    // Revealed once it sits below the bar, so the jump from y = 0 is never seen.
    void fitted.then(reveal);
    void fitted.then(() => reserveSidebarSpace({ port, log }));
  } else {
    reveal();
  }
  // This window's own providers, scheduler, shell and visibility (nothing is shared with the bar).
  const runtime = createWindowRuntime({ port, log });
  const stage = createStageLauncher({ port, bus, storage: storage(), log });
  let monitorName: string | null = null;
  port
    .currentMonitor()
    .then((m) => {
      monitorName = m?.name ?? null;
    })
    .catch(() => undefined);
  const monitor = (): string | null => monitorName;
  let controller: SectionsController | undefined;
  window.addEventListener('pagehide', () => {
    controller?.dispose();
    stage.dispose();
    bus.close();
  });

  /** Loads the registry and settings and mounts the sections. Runs before the bar's show. */
  const mountAll = async (): Promise<SectionsController> => {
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
    window.addEventListener('pagehide', () => {
      settings.dispose();
    });
    // Section files resolve against the module folder (`modules/<id>/`).
    const itemsOf = (core: CoreSettings): SectionItem[] =>
      applyDisabled(entries, core.disabled).flatMap((entry): SectionItem[] => {
        const spec = entry.manifest?.sidebarSection;
        return entry.status === 'resolved' && spec
          ? [
              {
                id: entry.id,
                title: spec.title,
                order: spec.order,
                entry: new URL(spec.entry, entry.baseUrl).href,
              },
            ]
          : [];
      });

    let layout: SidebarLayoutEntry[] = [];
    const remember = (sections: readonly ArrangedSection[]): void => {
      layout = sections.map(({ id, title, collapsed }) => ({ id, title, collapsed }));
      writeSidebarLayout(storage(), layout);
    };

    const mount = (core: CoreSettings): SectionsController => {
      const sections = arrangeSections(itemsOf(core), core.sidebar.sections);
      clearSkeleton(shell.list);
      remember(sections);
      shell.setCount(sections.length);
      return mountSections({
        target: shell.list,
        sections,
        importSection: (url): Promise<unknown> => import(/* @vite-ignore */ url),
        log,
        onCollapsedChange: (id, collapsed) => {
          layout = layout.map((e) => (e.id === id ? { ...e, collapsed } : e));
          writeSidebarLayout(storage(), layout);
          settings
            .updateCore((c) => {
              const rest = c.sidebar.sections.collapsed.filter((v) => v !== id);
              c.sidebar.sections.collapsed = collapsed ? [...rest, id] : rest;
            })
            .catch((error: unknown) => {
              log.error(`could not save section state: ${errorMessage(error)}`);
            });
        },
        createContext: (id, overlays) => {
          const entry = entries.find((e) => e.id === id);
          if (!entry) throw new Error(`module "${id}" is not in the registry`);
          return createModuleContext({
            entry,
            where: 'sidebar',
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
            settings: settings.module(id),
          });
        },
      });
    };

    const arrangeKeyOf = (core: CoreSettings): string =>
      JSON.stringify([core.sidebar.sections.order, core.sidebar.sections.hidden, core.disabled]);
    const initial = settings.core();
    let arrangeKey = arrangeKeyOf(initial);
    controller = mount(initial);
    // Collapsing only changes `collapsed`; order/hidden changes (e.g. from another window) rebuild.
    settings.onCoreChange((core) => {
      const key = arrangeKeyOf(core);
      if (key === arrangeKey) return;
      arrangeKey = key;
      controller?.dispose();
      controller = mount(core);
    });
    return controller;
  };

  // Started now, in parallel with the hello/show round trip to the bar.
  const ready = mountAll();
  ready.catch((error: unknown) => {
    log.error(`sidebar: sections failed to load: ${errorMessage(error)}`);
  });

  const render = async (show: OverlayShow): Promise<void> => {
    await ready;
    if (show.sectionId === undefined || !controller) return;
    await controller.expand(show.sectionId);
    controller.scrollTo(show.sectionId);
  };

  await bootOverlayWindow({ kind: 'sidebar', doc: document, port, bus, log, render });
}

boot().catch((error: unknown) => {
  log.error(`sidebar boot failed: ${errorMessage(error)}`);
});
