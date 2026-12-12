/**
 * Boot sequence shared by the panel and sidebar windows. The window cannot know the instance id the
 * bar controller chose (Zebar passes no params), so it generates its own `windowId`, says hello with
 * it and the controller adopts it. Rendering is injected: the entries decide what goes in the root.
 */
import type { Bus } from '../bus/bus';
import { realTimers, type Timers } from '../runtime/timers';
import type { ZebarPort } from '../runtime/zebar';
import { attachPanelLifecycle } from './lifecycle';
import { OVERLAY_TOPICS, isShow, type OverlayKind, type OverlayShow } from './protocol';

export const ORPHAN_TIMEOUT_MS = 3000;

export interface OverlayWindowLog {
  info?(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface OverlayWindowOptions {
  kind: OverlayKind;
  doc: Document;
  port: Pick<ZebarPort, 'closeSelf' | 'onFocusChanged'>;
  bus: Bus;
  log: OverlayWindowLog;
  render: (show: OverlayShow, target: HTMLElement) => void | Promise<void>;
  windowId?: (() => string) | undefined;
  timers?: Timers | undefined;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const defaultWindowId = (kind: OverlayKind): string =>
  `${kind}-${Math.random().toString(36).slice(2, 10)}`;

export async function bootOverlayWindow(options: OverlayWindowOptions): Promise<() => void> {
  const { kind, doc, port, bus, log, render } = options;
  const timers = options.timers ?? realTimers;
  const windowId = (options.windowId ?? ((): string => defaultWindowId(kind)))();
  const rootAttr = `data-axi-${kind}`;
  const closeTopic = {
    panel: OVERLAY_TOPICS.panelClose,
    sidebar: OVERLAY_TOPICS.sidebarClose,
    settings: OVERLAY_TOPICS.settingsClose,
  }[kind];

  let finished = false;
  let disposed = false;
  let orphanTimer: unknown = null;
  let detachLifecycle: () => void = () => undefined;

  const stopOrphanTimer = (): void => {
    if (orphanTimer === null) return;
    timers.clearTimeout(orphanTimer);
    orphanTimer = null;
  };
  const announceClosed = (): boolean => {
    if (finished || disposed) return false;
    finished = true;
    stopOrphanTimer();
    bus.emit(OVERLAY_TOPICS.closed, { kind, instance: windowId });
    return true;
  };
  const close = (): Promise<void> => {
    if (!announceClosed()) return Promise.resolve();
    return port.closeSelf();
  };

  const ensureRoot = (): HTMLElement => {
    const found = doc.querySelector<HTMLElement>(`[${rootAttr}]`);
    if (found) return found;
    const root = doc.createElement('div');
    root.setAttribute(rootAttr, '');
    (doc.getElementById('app') ?? doc.body).append(root);
    return root;
  };

  const offs = [
    bus.on(OVERLAY_TOPICS.show, (data) => {
      if (!isShow(data) || data.instance !== windowId || finished) return;
      // The settings window already rendered on boot; a later show must not stack a second copy.
      if (kind === 'settings') return;
      stopOrphanTimer();
      const report = (error: unknown): void => {
        log.error(`${kind}: render failed: ${errorMessage(error)}`);
      };
      try {
        Promise.resolve(render(data, ensureRoot())).catch(report);
      } catch (error) {
        report(error);
      }
    }),
    bus.on(closeTopic, () => {
      close().catch(() => undefined);
    }),
  ];

  const view = doc.defaultView ?? window;
  const onPagehide = (): void => {
    announceClosed();
  };
  view.addEventListener('pagehide', onPagehide);

  if (kind === 'panel') {
    try {
      detachLifecycle = await attachPanelLifecycle({
        doc,
        port: { closeSelf: close, onFocusChanged: (cb) => port.onFocusChanged(cb) },
        timers,
      });
    } catch (error) {
      log.warn(`panel: focus tracking unavailable: ${errorMessage(error)}`);
    }
  }

  // The settings window boots on its own: it never waits for a show, so no orphan timer.
  if (!finished && kind !== 'settings') {
    orphanTimer = timers.setTimeout(() => {
      orphanTimer = null;
      log.warn(`${kind}: no show received within ${String(ORPHAN_TIMEOUT_MS)} ms, closing`);
      close().catch(() => undefined);
    }, ORPHAN_TIMEOUT_MS);
  }
  bus.emit(OVERLAY_TOPICS.hello, { kind, instance: windowId });
  if (kind === 'settings') {
    // Esc closes it; outside clicks and blur do not (unlike the panel).
    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close().catch(() => undefined);
    };
    doc.addEventListener('keydown', onKeydown);
    detachLifecycle = () => {
      doc.removeEventListener('keydown', onKeydown);
    };
    // Render right away, without waiting for the controller's show.
    try {
      Promise.resolve(render({ instance: windowId }, ensureRoot())).catch((error: unknown) => {
        log.error(`${kind}: render failed: ${errorMessage(error)}`);
      });
    } catch (error) {
      log.error(`${kind}: render failed: ${errorMessage(error)}`);
    }
  }

  return () => {
    if (disposed) return;
    disposed = true;
    stopOrphanTimer();
    for (const off of offs) off();
    view.removeEventListener('pagehide', onPagehide);
    detachLifecycle();
  };
}
