// Parsing and safe calls shared by the chip (index.ts) and the panel. The Zebar `systray`
// output is untrusted: every reader degrades instead of throwing.

export interface TrayIcon {
  id: string;
  url: string;
  hash: string;
  /** Sanitized; never empty. */
  tooltip: string;
}

export type TrayHandler =
  | 'onHoverEnter'
  | 'onHoverLeave'
  | 'onHoverMove'
  | 'onRightClick'
  | 'onLeftClick'
  | 'onLeftDoubleClick'
  | 'onMiddleClick';

export interface Warn {
  warn(...args: unknown[]): void;
}

export const DEFAULT_MAX_ICONS = 6;
export const MAX_ICONS_LIMIT = 30;
const FALLBACK_TOOLTIP = 'Tray icon';

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// Bidi marks/embeddings/isolates could reorder surrounding UI text; C0/C1 controls are noise.
const BIDI = /[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/g;
const isControl = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
};

export function sanitizeTooltip(value: unknown): string {
  if (typeof value !== 'string') return FALLBACK_TOOLTIP;
  const text = Array.from(value.replace(/[\t\n\r]+/g, ' ').replace(BIDI, ''))
    .filter((ch) => !isControl(ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return text || FALLBACK_TOOLTIP;
}

/** Icons in provider order; entries without a non-empty string id are dropped, duplicates keep the first. */
export function readIcons(value: unknown): TrayIcon[] {
  const list = record(value)?.icons;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const icons: TrayIcon[] = [];
  for (const item of list as unknown[]) {
    const raw = record(item);
    const id = raw?.id;
    if (!raw || typeof id !== 'string' || id === '' || seen.has(id)) continue;
    seen.add(id);
    const url = typeof raw.iconUrl === 'string' ? raw.iconUrl : '';
    icons.push({
      id,
      url,
      hash: typeof raw.iconHash === 'string' ? raw.iconHash : url,
      tooltip: sanitizeTooltip(raw.tooltip),
    });
  }
  return icons;
}

/** `maxIcons` setting: integer 0..30, default 6. */
export function maxIconsOf(settings: unknown): number {
  const value = record(settings)?.maxIcons;
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_ICONS;
  return Math.min(MAX_ICONS_LIMIT, Math.max(0, Math.trunc(value)));
}

/** Calls `output[name](iconId)` as a method; a missing, throwing or rejecting handler only warns. */
export function callIcon(output: unknown, name: TrayHandler, iconId: string, log: Warn): void {
  const fn = record(output)?.[name];
  if (typeof fn !== 'function') {
    log.warn(`systray: handler "${name}" is not available (icon ${iconId})`);
    return;
  }
  const fail = (error: unknown): void => {
    log.warn(
      `systray: ${name} failed for icon ${iconId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  };
  try {
    const result: unknown = (fn as (this: unknown, id: string) => unknown).call(output, iconId);
    if (typeof (result as { then?: unknown } | null)?.then === 'function') {
      (result as Promise<unknown>).then(undefined, fail);
    }
  } catch (error) {
    fail(error);
  }
}
