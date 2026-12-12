// Sidebar window fix-ups: fill the viewport, sit below the bar and hold the AppBar reservation.
//
// Zebar 3.3.1 `dock_to_edge` (widget_factory.rs) reserves a full-height strip for a right-edge
// AppBar and positions the window at the monitor's top (`allocated_position.y`, line 559): the
// placement's offsetY/height are ignored. It runs once at creation, so the page nudges its own
// window down to the work-area top afterwards. The reserved strip is left untouched.
//
// On some machines Zebar's ABM_SETPOS no longer takes effect (the work area stays full width).
// Re-sending QUERYPOS + SETPOS for this window from an external process does reserve the space, so
// the page does that once after booting (`reserveSidebarSpace`): through the native helper
// `bin\axi-appbar.exe` (~30 ms) or, when it is missing or not allowed, PowerShell (~0.6 s). Zebar's
// own ABM_REMOVE on close still releases it. A reservation lost later (ABN_POSCHANGED) is not handled.
import { ARGS_PREFIX } from '../settings/script';
import type { ZebarPort } from '../runtime/zebar';
import { appBarHelperPath, buildAppBarArgs, buildReserveScript } from './reserve-script';

export const SIDEBAR_PAGE_CLASS = 'axi-sidebar-page';

/** Tags the document so the sidebar-only full-height rules in sections.css apply. */
export function markSidebarPage(doc: Document): void {
  doc.documentElement.classList.add(SIDEBAR_PAGE_CLASS);
}

export interface FitSidebarOptions {
  port: Pick<ZebarPort, 'currentMonitor' | 'setSelfTop'>;
  log: { warn(message: string): void };
}

/**
 * Moves the window's top edge to the monitor work-area top (physical px, i.e. just below the
 * docked bar), keeping its bottom edge. Never throws: on failure the sidebar stays where Zebar put it.
 */
export async function fitSidebarBelowBar({ port, log }: FitSidebarOptions): Promise<void> {
  try {
    const monitor = await port.currentMonitor();
    if (!monitor) return;
    await port.setSelfTop(monitor.workArea.y);
  } catch (error) {
    log.warn(
      `sidebar: could not move below the bar: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export interface ReserveSidebarOptions {
  port: Pick<ZebarPort, 'shellExec' | 'packId' | 'packDir'>;
  log: { info?(message: string): void; warn(message: string): void };
}

const STDERR_LIMIT = 200;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Re-sends the AppBar reservation (QUERYPOS + SETPOS) for this window: through the native helper
 * when Zebar can start it, else through PowerShell. Never throws: on failure it logs a warning
 * with the exit code and trimmed stderr.
 */
export async function reserveSidebarSpace({ port, log }: ReserveSidebarOptions): Promise<void> {
  try {
    const packId = port.packId();
    const args = buildAppBarArgs(packId);
    let result;
    try {
      result = await port.shellExec(appBarHelperPath(port.packDir()), args);
    } catch (error) {
      // Not compiled yet or no zpack rule (run `axi.ps1 sync`): same reservation, slower.
      log.info?.(`sidebar: AppBar helper unavailable (${errorMessage(error)}), using PowerShell`);
      result = await port.shellExec('powershell', [...ARGS_PREFIX, buildReserveScript(packId)]);
    }
    if (result.exitCode === 0) return;
    const stderr = result.stderr.trim().slice(0, STDERR_LIMIT);
    log.warn(
      `sidebar: could not reserve screen space (exit ${String(result.exitCode)}): ${stderr}`,
    );
  } catch (error) {
    log.warn(`sidebar: could not reserve screen space: ${errorMessage(error)}`);
  }
}
