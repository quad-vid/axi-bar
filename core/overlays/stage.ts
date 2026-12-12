/**
 * The stage: a full-screen window behind every other window (zOrder `bottom_most`), where modules with a
 * `stage` entry draw. There is at most one per monitor: `ctx.openStage()` opens or keeps the stage of the
 * monitor the calling window is on, `ctx.closeStage()` closes that one. The stages answer on the bus, so a
 * second start on the same monitor never stacks a second copy.
 *
 * Bus protocol (core namespace, closed to modules). Every message carries `monitor`, the monitor name
 * (`null` when unknown, which only matches other unknowns):
 * - `axi:stage:ping` → the stage on that monitor answers `axi:stage:here`.
 * - `axi:stage:here` is also sent when a stage boots; `axi:stage:gone` when it closes.
 * - `axi:stage:close` closes the stage on that monitor.
 */
import type { Bus } from '../bus/bus';
import { realTimers, type Timers } from '../runtime/timers';
import type { MonitorInfo, ZebarPort } from '../runtime/zebar';
import { stagePlacement } from './placement';

export const STAGE_WIDGET = 'stage';
export const STAGE_PRESET = 'default';
export const STAGE_TOPICS = {
  ping: 'axi:stage:ping',
  here: 'axi:stage:here',
  gone: 'axi:stage:gone',
  close: 'axi:stage:close',
} as const;
/** How long `open` waits for an answer to its ping before starting the window. */
export const STAGE_PING_MS = 250;
/** Another window that started this monitor's stage this recently wins: no second start. */
export const STAGE_LOCK_MS = 5000;
export const STAGE_LOCK_KEY = 'axi.stage.opening';

export interface StageMessage {
  monitor: string | null;
}

export function stageMonitor(data: unknown): string | null | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const m = (data as { monitor?: unknown }).monitor;
  return typeof m === 'string' || m === null ? m : undefined;
}

export interface StageLauncher {
  /** Starts this monitor's stage unless it answers (or another window started it in the last 5 s). */
  open(): Promise<void>;
  /** Closes this monitor's stage. */
  close(): void;
  dispose(): void;
}

export interface StageLauncherOptions {
  port: Pick<ZebarPort, 'startWidget' | 'startWidgetPreset' | 'currentMonitor'>;
  bus: Bus;
  timers?: Timers;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | undefined;
  log?: { warn(message: string): void };
}

const lockKey = (monitor: string | null): string => `${STAGE_LOCK_KEY}:${monitor ?? '?'}`;

function readLock(storage: StageLauncherOptions['storage'], key: string): number {
  try {
    const value = Number(storage?.getItem(key));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeLock(storage: StageLauncherOptions['storage'], key: string, value: number): void {
  try {
    storage?.setItem(key, String(value));
  } catch {
    // No storage: the ping is the only guard.
  }
}

export function createStageLauncher(options: StageLauncherOptions): StageLauncher {
  const { port, bus, storage } = options;
  const timers = options.timers ?? realTimers;
  /** Monitors whose stage answered. */
  const alive = new Set<string | null>();
  let opening: Promise<void> | null = null;
  let monitor: Promise<MonitorInfo | null> | null = null;
  const where = (): Promise<MonitorInfo | null> => {
    monitor ??= port.currentMonitor().catch(() => null);
    return monitor;
  };

  const offs = [
    bus.on(STAGE_TOPICS.here, (data) => {
      const m = stageMonitor(data);
      if (m !== undefined) alive.add(m);
    }),
    bus.on(STAGE_TOPICS.gone, (data) => {
      const m = stageMonitor(data);
      if (m !== undefined) alive.delete(m);
    }),
  ];

  const waitForAnswer = (name: string | null): Promise<void> =>
    new Promise((resolve) => {
      bus.emit(STAGE_TOPICS.ping, { monitor: name } satisfies StageMessage);
      timers.setTimeout(resolve, STAGE_PING_MS);
    });

  const start = async (): Promise<void> => {
    const info = await where();
    const name = info?.name ?? null;
    alive.delete(name);
    await waitForAnswer(name);
    if (alive.has(name)) return;
    const now = timers.now();
    const key = lockKey(name);
    if (now - readLock(storage, key) < STAGE_LOCK_MS) return;
    writeLock(storage, key, now);
    if (info?.name) await port.startWidget(STAGE_WIDGET, stagePlacement(info));
    else {
      options.log?.warn('stage: monitor unknown, opening on the primary monitor');
      await port.startWidgetPreset(STAGE_WIDGET, STAGE_PRESET);
    }
  };

  return {
    open() {
      opening ??= start().finally(() => {
        opening = null;
      });
      return opening;
    },
    close() {
      void where().then((info) => {
        const name = info?.name ?? null;
        alive.delete(name);
        writeLock(storage, lockKey(name), 0);
        bus.emit(STAGE_TOPICS.close, { monitor: name } satisfies StageMessage);
      });
    },
    dispose() {
      for (const off of offs) off();
    },
  };
}

export interface StageWindowOptions {
  bus: Bus;
  port: Pick<ZebarPort, 'closeSelf'>;
  /** Name of the monitor this stage covers. */
  monitor: string | null;
  target?: EventTarget;
}

/** A stage's side of the protocol: answers pings for its monitor, closes on request, says goodbye. */
export function attachStageWindow(options: StageWindowOptions): () => void {
  const { bus, port, monitor } = options;
  const target = options.target ?? window;
  const mine = (data: unknown): boolean => stageMonitor(data) === monitor;
  let closed = false;
  const goodbye = (): void => {
    if (closed) return;
    closed = true;
    bus.emit(STAGE_TOPICS.gone, { monitor } satisfies StageMessage);
  };
  const offs = [
    bus.on(STAGE_TOPICS.ping, (data) => {
      if (!closed && mine(data)) bus.emit(STAGE_TOPICS.here, { monitor } satisfies StageMessage);
    }),
    bus.on(STAGE_TOPICS.close, (data) => {
      if (!mine(data)) return;
      goodbye();
      port.closeSelf().catch(() => undefined);
    }),
  ];
  target.addEventListener('pagehide', goodbye);
  bus.emit(STAGE_TOPICS.here, { monitor } satisfies StageMessage);
  return () => {
    for (const off of offs) off();
    target.removeEventListener('pagehide', goodbye);
  };
}
