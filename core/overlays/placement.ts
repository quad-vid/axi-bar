// Pure placement maths for popovers and the sidebar (no zebar access).
import type { MonitorInfo, WidgetPlacement } from '../runtime/zebar';

export const POPOVER_MAX_HEIGHT = 560;
export const SIDEBAR_MIN = 320;
export const SIDEBAR_MAX = 560;
export const SIDEBAR_DEFAULT = 400;

const POPOVER_MARGIN = 8;
const POPOVER_GAP = 8;

const px = (n: number): string => `${String(Math.round(n))}px`;

const clamp = (n: number, min: number, max: number): number =>
  Math.min(Math.max(n, min), Math.max(min, max));

function byName(monitor: MonitorInfo): WidgetPlacement['monitorSelection'] {
  return { type: 'name', match: monitor.name ?? '' };
}

export interface PopoverInput {
  monitor: MonitorInfo;
  /**
   * CSS px in the bar window, `left`/`right` relative to the monitor's left edge. `island` picks
   * the alignment: left edge for the left island, centred for the centre, right edge otherwise.
   */
  chip: { left: number; right: number; bottom: number; island?: string };
  width?: number;
}

export function popoverPlacement({ monitor, chip, width = 360 }: PopoverInput): WidgetPlacement {
  const monitorCssWidth = monitor.size.width / monitor.scaleFactor;
  const start =
    chip.island === 'left'
      ? chip.left
      : chip.island === 'center'
        ? (chip.left + chip.right) / 2 - width / 2
        : chip.right - width;
  const offsetX = clamp(start, POPOVER_MARGIN, monitorCssWidth - width - POPOVER_MARGIN);
  return {
    anchor: 'top_left',
    offsetX: px(offsetX),
    offsetY: px(chip.bottom + POPOVER_GAP),
    width: px(width),
    height: px(POPOVER_MAX_HEIGHT),
    monitorSelection: byName(monitor),
    dockToEdge: { enabled: false, edge: null, windowMargin: '0px' },
  };
}

export interface SidebarInput {
  monitor: MonitorInfo;
  width?: number;
  barHeight?: number;
}

export function sidebarPlacement({
  monitor,
  width = SIDEBAR_DEFAULT,
  barHeight = 40,
}: SidebarInput): WidgetPlacement {
  const safe = Number.isFinite(width) ? width : SIDEBAR_DEFAULT;
  return {
    anchor: 'top_right',
    offsetX: '0px',
    offsetY: px(barHeight),
    width: px(clamp(safe, SIDEBAR_MIN, SIDEBAR_MAX)),
    height: `calc(100% - ${px(barHeight)})`,
    monitorSelection: byName(monitor),
    dockToEdge: { enabled: true, edge: 'right', windowMargin: '0px' },
  };
}

export const SETTINGS_WIDTH = 1100;
export const SETTINGS_HEIGHT = 720;

/** Centres the settings window on the monitor's work area (CSS px, relative to the monitor). */
export function settingsPlacement(monitor: MonitorInfo): WidgetPlacement {
  const scale = monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
  const area = monitor.workArea;
  const areaW = area.width / scale;
  const areaH = area.height / scale;
  const width = Math.min(SETTINGS_WIDTH, areaW);
  const height = Math.min(SETTINGS_HEIGHT, areaH);
  const left = (area.x - monitor.position.x) / scale + (areaW - width) / 2;
  const top = (area.y - monitor.position.y) / scale + (areaH - height) / 2;
  return {
    anchor: 'top_left',
    offsetX: px(left),
    offsetY: px(top),
    width: px(width),
    height: px(height),
    monitorSelection: byName(monitor),
    dockToEdge: { enabled: false, edge: null, windowMargin: '0px' },
  };
}

/** The stage: the whole monitor (its widget config makes it bottom_most). */
export function stagePlacement(monitor: MonitorInfo): WidgetPlacement {
  return {
    anchor: 'top_left',
    offsetX: '0px',
    offsetY: '0px',
    width: '100%',
    height: '100%',
    monitorSelection: byName(monitor),
    dockToEdge: { enabled: false, edge: null, windowMargin: '0px' },
  };
}
