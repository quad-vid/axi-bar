/**
 * Renders a module panel inside the panel window (docs/modules.md "Add a panel"). Each render builds
 * a full `PanelContext`; the previous one (its cleanup and its ctx) is released first, and again
 * when the window is disposed. A failure is rethrown for the window to log; the panel stays empty.
 */
import type { ContextHandle } from '../slots/context';
import type { RegistryEntry } from '../registry/registry';
import type { MountCleanup, PanelContext } from '../sdk/types';
import type { OverlayShow } from './protocol';
import type { OverlayController } from './controller';

export type PanelOverlays = Pick<OverlayController, 'openPanel' | 'openSidebar' | 'closePanel'>;

export interface PanelRenderDeps {
  /** Resolves a module of the registry; `undefined` when unknown. */
  loadEntry(moduleId: string): Promise<RegistryEntry | undefined>;
  /** Builds the full ctx (`where: 'panel'`). May throw or reject. */
  createContext(
    entry: RegistryEntry,
    overlays: PanelOverlays,
  ): ContextHandle | Promise<ContextHandle>;
  /** Imports the panel file; resolves to the module namespace. */
  importPanel(url: string): Promise<unknown>;
  /** Closes this panel (emits the panelClose topic). */
  close(): void;
  log: { warn(message: string): void };
}

export interface PanelRenderer {
  render(show: OverlayShow, target: HTMLElement): Promise<void>;
  /** Releases the current panel. */
  dispose(): void;
}

/** The Aurora island (360 px wide, 12 px padding) that hosts the module panel. */
export function island(target: HTMLElement): HTMLElement {
  let el = target.querySelector<HTMLElement>(':scope > .axi-island');
  if (!el) {
    el = document.createElement('div');
    el.className = 'axi-island';
    el.style.width = '360px';
    el.style.padding = '12px';
    target.replaceChildren(el);
  }
  return el;
}

interface Current {
  handle: ContextHandle;
  cleanup?: MountCleanup;
}

export function createPanelRenderer(deps: PanelRenderDeps): PanelRenderer {
  const { log } = deps;
  let current: Current | undefined;
  let generation = 0;

  const release = (): void => {
    const previous = current;
    current = undefined;
    if (!previous) return;
    try {
      previous.cleanup?.();
    } catch (error) {
      log.warn(`panel cleanup threw: ${error instanceof Error ? error.message : String(error)}`);
    }
    previous.handle.dispose();
  };

  const overlaysFor = (id: string): PanelOverlays => {
    const unavailable = (api: string): Promise<void> => {
      log.warn(`[${id}] ctx.${api} is not available in the panel`);
      return Promise.resolve();
    };
    return {
      openPanel: () => unavailable('openPanel'),
      openSidebar: () => unavailable('openSidebar'),
      closePanel: () => {
        deps.close();
      },
    };
  };

  return {
    async render(show, target) {
      if (show.moduleId === undefined) throw new Error('show without moduleId');
      const moduleId = show.moduleId;
      const mine = ++generation;
      release();

      const entry = await deps.loadEntry(moduleId);
      const panel = entry?.manifest?.panel;
      if (entry?.status !== 'resolved' || panel === undefined) {
        throw new Error(`module "${moduleId}" has no panel`);
      }
      const mod = await deps.importPanel(`${entry.baseUrl}${panel}`);
      const mountPanel =
        typeof mod === 'object' && mod !== null
          ? (mod as { mountPanel?: unknown }).mountPanel
          : undefined;
      if (typeof mountPanel !== 'function') {
        throw new Error(`module "${moduleId}": "${panel}" must export mountPanel`);
      }
      const handle = await deps.createContext(entry, overlaysFor(moduleId));
      // A newer show (or dispose) arrived while loading: this one is stale.
      if (mine !== generation) {
        handle.dispose();
        return;
      }
      const mounted: Current = { handle };
      current = mounted;
      const ctx: PanelContext = {
        ...handle.ctx,
        payload: show.payload,
        close: () => {
          deps.close();
        },
      };
      const el = island(target);
      el.replaceChildren();
      try {
        const result = await (mountPanel as (el: HTMLElement, ctx: PanelContext) => unknown)(
          el,
          ctx,
        );
        if (typeof result === 'function') mounted.cleanup = result as MountCleanup;
      } catch (error) {
        if (current === mounted) release();
        throw error;
      }
      // Replaced or disposed while the mount was running.
      if (current !== mounted) {
        mounted.cleanup?.();
        handle.dispose();
      }
    },
    dispose() {
      generation++;
      release();
    },
  };
}
