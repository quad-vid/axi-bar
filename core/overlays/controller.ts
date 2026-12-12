/**
 * Overlay controller living in each bar window. Launches the panel/sidebar widgets and keeps the
 * overlay state (shared by every bar window through the bus, one bar per monitor).
 */
import type { Bus, BusLog } from '../bus/bus';
import type { MonitorInfo, WidgetPlacement, ZebarPort } from '../runtime/zebar';
import { popoverPlacement, settingsPlacement, sidebarPlacement } from './placement';
import {
  OVERLAY_TOPICS,
  isClosed,
  isHello,
  isOpened,
  isSidebarToggle,
  type OverlayKind,
  type OverlayOpened,
  type OverlayShow,
} from './protocol';

export interface OverlayLog extends BusLog {
  info?(message: string): void;
}

export interface OverlayControllerOptions {
  barId: string;
  port: Pick<ZebarPort, 'startWidget' | 'currentMonitor'>;
  bus: Bus;
  log: OverlayLog;
  chipRect: (
    moduleId: string,
  ) => { left: number; right: number; bottom: number; island?: string } | null;
  /** Whether this bar's monitor is the GlazeWM-focused one. Absent means yes. */
  isFocusedMonitor?: () => boolean;
  sidebarWidth?: () => number;
  barHeight?: number;
  newInstance?: () => string;
  now?: () => number;
}

export interface OverlayController {
  openPanel(
    moduleId: string,
    payload?: unknown,
    mode?: 'popover' | 'sidebar',
    sectionId?: string,
  ): Promise<void>;
  openSidebar(sectionId?: string): Promise<void>;
  /** Opens the settings window; a no-op while it is already open. */
  openSettings(): Promise<void>;
  closePanel(): void;
  toggleSidebar(): Promise<void>;
  current(): { kind: OverlayKind; moduleId?: string } | null;
  onChange(cb: () => void): () => void;
  attachDismiss(doc: Document): () => void;
  dispose(): void;
}

/** A click on the chip that just dismissed its panel must not reopen it. */
export const DISMISS_GRACE_MS = 400;

interface State extends OverlayOpened {
  /** Only known for overlays launched by this bar. */
  moduleId?: string;
  payload?: unknown;
  sectionId?: string;
  /** Launched by this bar and still waiting for the window's hello (which names the instance). */
  awaitingHello?: boolean;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function createOverlayController(options: OverlayControllerOptions): OverlayController {
  const { barId, port, bus, log, chipRect } = options;
  const now = options.now ?? Date.now;
  const newInstance =
    options.newInstance ?? ((): string => `${barId}-${Math.random().toString(36).slice(2, 10)}`);

  let overlay: State | null = null;
  /** The settings window lives beside the panel/sidebar overlay (the sidebar may stay open). */
  let settingsWin: State | null = null;
  let dismissed: { moduleId: string; at: number } | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();
  const detachers = new Set<() => void>();

  const state = (): State | null => overlay;
  const slot = (kind: OverlayKind): State | null => (kind === 'settings' ? settingsWin : overlay);
  const setSlot = (kind: OverlayKind, next: State | null): void => {
    if (kind === 'settings') settingsWin = next;
    else overlay = next;
  };
  const notify = (): void => {
    for (const cb of [...listeners]) cb();
  };
  const setState = (next: State | null, kind?: OverlayKind): void => {
    setSlot(kind ?? next?.kind ?? 'panel', next);
    notify();
  };

  const emitShow = (show: OverlayShow): void => {
    bus.emit(OVERLAY_TOPICS.show, show);
  };

  const offs = [
    bus.on(OVERLAY_TOPICS.hello, (data) => {
      if (!isHello(data)) return;
      const s = slot(data.kind);
      if (s?.owner !== barId || s.awaitingHello !== true || s.kind !== data.kind) return;
      // The window picked its own id (Zebar passes it no params): adopt it as the instance.
      const bound: State = { ...s, instance: data.instance };
      delete bound.awaitingHello;
      setSlot(data.kind, bound);
      bus.emit(OVERLAY_TOPICS.opened, {
        kind: s.kind,
        owner: barId,
        monitor: s.monitor,
        instance: data.instance,
      });
      const show: OverlayShow = { instance: data.instance };
      if (s.moduleId !== undefined) show.moduleId = s.moduleId;
      if (s.payload !== undefined) show.payload = s.payload;
      if (s.sectionId !== undefined) show.sectionId = s.sectionId;
      emitShow(show);
    }),
    bus.on(OVERLAY_TOPICS.opened, (data) => {
      if (!isOpened(data)) return;
      const s = slot(data.kind);
      // Our own launch already set the state synchronously.
      if (data.owner === barId && s?.instance === data.instance) return;
      setState({ ...data }, data.kind);
    }),
    bus.on(OVERLAY_TOPICS.sidebarToggle, (data) => {
      if (!isSidebarToggle(data)) return;
      const s = state();
      if (s?.kind === 'sidebar') {
        // Every bar sees the same state: only the owner emits the close.
        if (s.owner === barId) bus.emit(OVERLAY_TOPICS.sidebarClose, {});
        return;
      }
      if (options.isFocusedMonitor && !options.isFocusedMonitor()) return;
      openSidebar().catch((error: unknown) => {
        log.error(`overlay: sidebar toggle failed: ${errorMessage(error)}`);
      });
    }),
    bus.on(OVERLAY_TOPICS.settingsOpen, () => {
      // The bar that owns the open sidebar answers; with no sidebar, the focused monitor's bar.
      const s = state();
      const mine =
        s?.kind === 'sidebar'
          ? s.owner === barId
          : !options.isFocusedMonitor || options.isFocusedMonitor();
      if (!mine) return;
      openSettings().catch((error: unknown) => {
        log.error(`overlay: settings open failed: ${errorMessage(error)}`);
      });
    }),
    bus.on(OVERLAY_TOPICS.closed, (data) => {
      if (!isClosed(data)) return;
      const s = slot(data.kind);
      if (s?.instance !== data.instance || s.kind !== data.kind) return;
      setState(null, data.kind);
    }),
  ];

  async function launch(
    kind: OverlayKind,
    monitor: MonitorInfo,
    placement: WidgetPlacement,
    extra: Pick<State, 'moduleId' | 'payload' | 'sectionId'>,
  ): Promise<void> {
    const instance = newInstance();
    const monitorName = monitor.name ?? '';
    setState({
      kind,
      owner: barId,
      monitor: monitorName,
      instance,
      awaitingHello: true,
      ...extra,
    });
    bus.emit(OVERLAY_TOPICS.opened, { kind, owner: barId, monitor: monitorName, instance });
    try {
      await port.startWidget(kind, placement);
    } catch (error) {
      log.error(`overlay: could not start ${kind}: ${errorMessage(error)}`);
      if (slot(kind)?.instance === instance) setState(null, kind);
      bus.emit(OVERLAY_TOPICS.closed, { kind, instance });
    }
  }

  async function currentMonitor(): Promise<MonitorInfo | null> {
    const monitor = await port.currentMonitor();
    if (!monitor) log.warn('overlay: current monitor is unknown, not opening');
    return monitor;
  }

  function closePanelNow(): void {
    if (state()?.kind === 'panel') bus.emit(OVERLAY_TOPICS.panelClose, {});
  }

  function closeSettingsNow(): void {
    if (settingsWin) bus.emit(OVERLAY_TOPICS.settingsClose, {});
  }

  async function openSettings(): Promise<void> {
    if (settingsWin) return;
    const monitor = await currentMonitor();
    if (!monitor || settingsWin) return;
    closePanelNow();
    await launch('settings', monitor, settingsPlacement(monitor), {});
  }

  async function openSidebar(sectionId?: string): Promise<void> {
    const monitor = await currentMonitor();
    if (!monitor) return;
    const s = state();
    if (s?.kind === 'panel') closePanelNow();
    if (s?.kind === 'sidebar') {
      if (s.monitor === (monitor.name ?? '')) {
        if (sectionId !== undefined) {
          if (s.owner === barId) overlay = { ...s, sectionId };
          emitShow({ instance: s.instance, sectionId });
        }
        return;
      }
      bus.emit(OVERLAY_TOPICS.sidebarClose, {});
    }
    const width = options.sidebarWidth?.();
    const placement = sidebarPlacement({
      monitor,
      ...(width !== undefined ? { width } : {}),
      ...(options.barHeight !== undefined ? { barHeight: options.barHeight } : {}),
    });
    await launch('sidebar', monitor, placement, sectionId !== undefined ? { sectionId } : {});
  }

  async function openPanel(
    moduleId: string,
    payload?: unknown,
    mode: 'popover' | 'sidebar' = 'popover',
    sectionId?: string,
  ): Promise<void> {
    if (mode === 'sidebar' || state()?.kind === 'sidebar') {
      return openSidebar(sectionId ?? moduleId);
    }
    if (dismissed?.moduleId === moduleId && now() - dismissed.at < DISMISS_GRACE_MS) {
      dismissed = null;
      return;
    }
    dismissed = null;
    const s = state();
    if (s?.kind === 'panel' && s.moduleId === moduleId) {
      closePanelNow();
      return;
    }
    const monitor = await currentMonitor();
    if (!monitor) return;
    const chip = chipRect(moduleId);
    if (!chip) {
      log.warn(`overlay: no chip found for module "${moduleId}", not opening its panel`);
      return;
    }
    if (state()?.kind === 'sidebar') return openSidebar(sectionId ?? moduleId);
    closePanelNow();
    closeSettingsNow();
    await launch('panel', monitor, popoverPlacement({ monitor, chip }), {
      moduleId,
      ...(payload !== undefined ? { payload } : {}),
    });
  }

  return {
    openPanel,
    openSidebar,
    openSettings,
    closePanel: closePanelNow,
    toggleSidebar() {
      if (state()?.kind === 'sidebar') {
        bus.emit(OVERLAY_TOPICS.sidebarClose, {});
        return Promise.resolve();
      }
      return openSidebar();
    },
    current() {
      const s = state() ?? settingsWin;
      if (!s) return null;
      return s.moduleId !== undefined ? { kind: s.kind, moduleId: s.moduleId } : { kind: s.kind };
    },
    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    attachDismiss(doc) {
      const onPointerdown = (): void => {
        const s = state();
        if (s?.kind !== 'panel') return;
        if (s.moduleId !== undefined) dismissed = { moduleId: s.moduleId, at: now() };
        closePanelNow();
      };
      doc.addEventListener('pointerdown', onPointerdown);
      const detach = (): void => {
        doc.removeEventListener('pointerdown', onPointerdown);
        detachers.delete(detach);
      };
      detachers.add(detach);
      return detach;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) off();
      for (const detach of [...detachers]) detach();
      listeners.clear();
    },
  };
}
