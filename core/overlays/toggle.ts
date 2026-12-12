/**
 * Boot of the `toggle` widget: a 1×1 px transparent window that GlazeWM's shortcut starts through
 * `axi.ps1 sidebar-toggle`. It tells the bars to toggle the sidebar and closes itself; it never
 * shows UI nor joins the overlay protocol.
 */
import type { Bus } from '../bus/bus';
import { realTimers, type Timers } from '../runtime/timers';
import type { ZebarPort } from '../runtime/zebar';
import { OVERLAY_TOPICS } from './protocol';

/** Gives the bus message time to reach the bars before the window goes away. */
export const TOGGLE_CLOSE_DELAY_MS = 150;

export interface SidebarToggleOptions {
  bus: Bus;
  port: Pick<ZebarPort, 'closeSelf'>;
  log: { error(message: string): void };
  timers?: Timers;
}

/** Emits the toggle once, closes after the delay. Returns a disposer that cancels the close. */
export function bootSidebarToggle(options: SidebarToggleOptions): () => void {
  const { bus, port, log } = options;
  const timers = options.timers ?? realTimers;
  bus.emit(OVERLAY_TOPICS.sidebarToggle, {});
  const handle = timers.setTimeout(() => {
    port.closeSelf().catch((error: unknown) => {
      log.error(
        `toggle: could not close: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }, TOGGLE_CLOSE_DELAY_MS);
  return () => {
    timers.clearTimeout(handle);
  };
}
