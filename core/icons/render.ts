import { GLYPHS, type IconName } from './glyphs.generated';

export type { IconName };

export interface IconOptions {
  /** 0–1. Battery, wifi, volume. */
  level?: number;
  charging?: boolean;
  /** Wifi/ethernet/bluetooth disconnected or off. */
  off?: boolean;
}

const FALLBACK: IconName = 'question';

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/** Battery thresholds: 0–10 %, 10–30 %, 30–60 %, 60–85 %, above 85 %. Unknown level → alert. */
export function batteryGlyph(level?: number, charging = false): IconName {
  if (level === undefined || !Number.isFinite(level)) {
    return charging ? 'battery_charging' : 'battery_alert';
  }
  const l = clamp01(level);
  const step = l <= 0.1 ? 0 : l <= 0.3 ? 1 : l <= 0.6 ? 2 : l <= 0.85 ? 3 : 4;
  return `battery${charging ? '_charging' : ''}_${step}` as IconName;
}

/** Wifi bars 0–4 (nearest). `off` → disconnected glyph. */
export function wifiGlyph(level?: number, off = false): IconName {
  if (off) return 'wifi_disconnected';
  if (level === undefined || !Number.isFinite(level)) return 'wifi_0';
  return `wifi_${Math.round(clamp01(level) * 4)}` as IconName;
}

/** Volume: muted or 0 → off; (0, 1/3) low; [1/3, 2/3) medium; above → high. */
export function volumeGlyph(level?: number, muted = false): IconName {
  if (muted || level === undefined || !Number.isFinite(level) || level <= 0) return 'volume_0';
  const l = clamp01(level);
  return l < 1 / 3 ? 'volume_1' : l < 2 / 3 ? 'volume_2' : 'volume_3';
}

/** Resolves a requested name (+ state) to a known glyph name; never throws. */
export function resolveIcon(name: string, opts: IconOptions = {}): IconName {
  const key = String(name).trim().toLowerCase().replace(/-/g, '_');
  switch (key) {
    case 'battery':
      return batteryGlyph(opts.level, opts.charging);
    case 'wifi':
      return wifiGlyph(opts.level, opts.off);
    case 'volume':
      return volumeGlyph(opts.level, opts.off);
    case 'ethernet':
      return opts.off ? 'ethernet_off' : 'ethernet';
    case 'bluetooth':
      return opts.off ? 'bluetooth_off' : 'bluetooth';
    default:
      return Object.hasOwn(GLYPHS, key) ? (key as IconName) : FALLBACK;
  }
}

/** `<span class="axi-icon" aria-hidden="true">` holding one glyph. */
export function renderIcon(name: string, opts: IconOptions = {}): HTMLElement {
  const icon = resolveIcon(name, opts);
  const el = document.createElement('span');
  el.className = 'axi-icon';
  el.setAttribute('aria-hidden', 'true');
  el.dataset.icon = icon;
  el.textContent = GLYPHS[icon];
  return el;
}
