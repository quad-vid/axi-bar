// Reserved bus topics and message shapes shared by the bar controllers and the overlay windows.

export const OVERLAY_TOPICS = {
  /** Overlay window → controllers, on boot. */
  hello: 'axi:overlay:hello',
  /** Controller → overlay window: what to display. */
  show: 'axi:overlay:show',
  /** Controller → everyone, after launching an overlay. */
  opened: 'axi:overlay:opened',
  /** Overlay window → everyone, when it closes. */
  closed: 'axi:overlay:closed',
  panelClose: 'axi:panel:close',
  sidebarClose: 'axi:sidebar:close',
  /** Controller or window → the settings window: close. */
  settingsClose: 'axi:settings:close',
  /** Sidebar → bars: open the settings window (the sidebar owner's bar launches it). */
  settingsOpen: 'axi:settings:open',
  /** `toggle` widget (GlazeWM shortcut) → bars: open or close the sidebar. */
  sidebarToggle: 'axi:sidebar:toggle',
} as const;

export type OverlayKind = 'panel' | 'sidebar' | 'settings';

export interface OverlayHello {
  kind: OverlayKind;
  instance: string;
}

export interface OverlayShow {
  instance: string;
  moduleId?: string;
  payload?: unknown;
  sectionId?: string;
}

export interface OverlayOpened {
  kind: OverlayKind;
  /** Id of the bar that launched the overlay. */
  owner: string;
  monitor: string;
  instance: string;
}

export interface OverlayClosed {
  kind: OverlayKind;
  instance: string;
}

function record(x: unknown): Record<string, unknown> | null {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : null;
}

const isKind = (x: unknown): x is OverlayKind =>
  x === 'panel' || x === 'sidebar' || x === 'settings';
const isId = (x: unknown): x is string => typeof x === 'string' && x !== '';
const isOptionalString = (x: unknown): boolean => x === undefined || typeof x === 'string';

export function isHello(x: unknown): x is OverlayHello {
  const r = record(x);
  return r !== null && isKind(r.kind) && isId(r.instance);
}

export type SidebarToggle = Record<string, unknown>;

export function isSidebarToggle(x: unknown): x is SidebarToggle {
  return record(x) !== null;
}

export function isShow(x: unknown): x is OverlayShow {
  const r = record(x);
  return (
    r !== null && isId(r.instance) && isOptionalString(r.moduleId) && isOptionalString(r.sectionId)
  );
}

export function isOpened(x: unknown): x is OverlayOpened {
  const r = record(x);
  return (
    r !== null &&
    isKind(r.kind) &&
    isId(r.owner) &&
    typeof r.monitor === 'string' &&
    isId(r.instance)
  );
}

export function isClosed(x: unknown): x is OverlayClosed {
  const r = record(x);
  return r !== null && isKind(r.kind) && isId(r.instance);
}
