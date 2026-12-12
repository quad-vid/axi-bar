// Parsing and formatting shared by the chip (index.ts), the panel and the sidebar section.
// Provider outputs are untrusted: every reader degrades to "unknown" instead of throwing.
import type { ModuleContext } from '../../core/sdk';

export type BatteryState = 'discharging' | 'charging' | 'full' | 'empty' | 'unknown';

export interface BatteryInfo {
  /** 0-100; `undefined` means there is no battery (or no usable reading). */
  charge?: number;
  health?: number;
  state: BatteryState;
  charging: boolean;
  /** Time to empty (discharging) or to full (charging), in ms. */
  remainingMs?: number;
}

export type NetworkKind = 'wifi' | 'ethernet' | 'disconnected' | 'unknown';

export interface NetworkInfo {
  kind: NetworkKind;
  ssid?: string;
  /** 0-100, Wi-Fi only. */
  signal?: number;
  /** IPv4 without the prefix length. */
  ip?: string;
}

/** Rates in bits per second. */
export interface TrafficRates {
  down: number;
  up: number;
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function percent(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : undefined;
}

function positiveMs(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

const STATES: readonly BatteryState[] = ['discharging', 'charging', 'full', 'empty', 'unknown'];

export function readBattery(value: unknown): BatteryInfo {
  const output = record(value);
  const state = STATES.find((candidate) => candidate === output?.state) ?? 'unknown';
  const charging =
    typeof output?.isCharging === 'boolean' ? output.isCharging : state === 'charging';
  const charge = percent(output?.chargePercent);
  const health = percent(output?.healthPercent);
  const remainingMs = positiveMs(charging ? output?.timeTillFull : output?.timeTillEmpty);
  return {
    state,
    charging,
    ...(charge === undefined ? {} : { charge }),
    ...(health === undefined ? {} : { health }),
    ...(remainingMs === undefined || state === 'full' ? {} : { remainingMs }),
  };
}

/** "3 h 02 min", "45 min"; `undefined` for null or unusable input. */
export function formatDuration(ms: unknown): string | undefined {
  const value = positiveMs(ms);
  if (value === undefined) return undefined;
  const minutes = Math.max(1, Math.round(value / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0
    ? `${String(hours)} h ${String(minutes % 60).padStart(2, '0')} min`
    : `${String(minutes)} min`;
}

/** Filled segments out of five: round(charge / 20). */
export function segments(charge: number | undefined): number {
  if (charge === undefined || !Number.isFinite(charge)) return 0;
  return Math.min(5, Math.max(0, Math.round(charge / 20)));
}

export function batteryStatus(info: BatteryInfo): string {
  const state = info.state === 'unknown' && info.charging ? 'charging' : info.state;
  const time = formatDuration(info.remainingMs);
  switch (state) {
    case 'discharging':
      return time ? `Discharging · ${time} left` : 'Discharging';
    case 'charging':
      return time ? `Charging · ${time} to full` : 'Charging';
    case 'full':
      return 'Full';
    case 'empty':
      return 'Empty';
    default:
      return 'Unknown';
  }
}

/** The short remaining-time text of the sidebar section ("3 h 02 min"). */
export function remainingText(info: BatteryInfo): string | undefined {
  return formatDuration(info.remainingMs);
}

/** `192.168.1.34/24` -> `192.168.1.34`. */
export function stripPrefix(address: string): string {
  const slash = address.indexOf('/');
  return slash === -1 ? address : address.slice(0, slash);
}

// Bidi embeddings/overrides (U+202A-202E) and isolates (U+2066-2069) could reorder the
// surrounding UI text, so an SSID never carries them.
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

export function sanitizeSsid(ssid: string): string {
  return ssid.replace(BIDI_CONTROLS, '').trim();
}

export function readNetwork(value: unknown): NetworkInfo {
  const output = record(value);
  if (output?.defaultInterface === null) return { kind: 'disconnected' };
  const iface = record(output?.defaultInterface);
  const type = iface?.type;
  if (type !== 'wifi' && type !== 'ethernet') return { kind: 'unknown' };

  const addresses = Array.isArray(iface?.ipv4Addresses) ? (iface.ipv4Addresses as unknown[]) : [];
  const address = addresses.find((a): a is string => typeof a === 'string' && a.trim() !== '');
  const ip = address === undefined ? undefined : stripPrefix(address.trim());
  const base: NetworkInfo = { kind: type, ...(ip ? { ip } : {}) };
  if (type === 'ethernet') return base;

  const gateway = record(output?.defaultGateway);
  const ssid = typeof gateway?.ssid === 'string' ? sanitizeSsid(gateway.ssid) : '';
  const signal = percent(gateway?.signalStrength);
  return {
    ...base,
    ...(ssid ? { ssid } : {}),
    ...(signal === undefined ? {} : { signal }),
  };
}

export function networkTitle(info: NetworkInfo): string {
  switch (info.kind) {
    case 'wifi':
      return info.ssid ? `Wi-Fi · ${info.ssid}` : 'Wi-Fi';
    case 'ethernet':
      return 'Ethernet';
    case 'disconnected':
      return 'Disconnected';
    default:
      return '—';
  }
}

/** Which settings page the network button opens. */
export function networkButton(info: NetworkInfo): { label: string; exec: string } {
  return info.kind === 'wifi'
    ? { label: 'Wi-Fi settings', exec: 'wifi-settings' }
    : { label: 'Network settings', exec: 'network-settings' };
}

const RATE_UNITS = ['b/s', 'kb/s', 'Mb/s', 'Gb/s'] as const;

/** `85 kb/s`, `1.2 Mb/s`, `0 b/s`; `—` for missing or invalid input. One decimal below 10. */
export function formatRate(bitsPerSecond: number | undefined): string {
  if (bitsPerSecond === undefined || !Number.isFinite(bitsPerSecond) || bitsPerSecond < 0) {
    return '—';
  }
  let unit = 0;
  let scaled = bitsPerSecond;
  const round = (n: number): number =>
    unit > 0 && n < 10 ? Math.round(n * 10) / 10 : Math.round(n);
  while (scaled >= 1000 && unit < RATE_UNITS.length - 1) {
    scaled /= 1000;
    unit++;
  }
  let shown = round(scaled);
  if (shown >= 1000 && unit < RATE_UNITS.length - 1) {
    unit++;
    shown = round(shown / 1000);
  }
  return `${String(shown)} ${RATE_UNITS[unit] ?? 'b/s'}`;
}

function bytesOf(measure: unknown): number | undefined {
  const bytes = record(measure)?.bytes;
  return typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0 ? bytes : undefined;
}

/**
 * Bits per second. Zebar 3.3.1 already reports `traffic.received/transmitted` as bytes per second
 * (it divides by its own refresh interval), so this only converts bytes to bits.
 */
export function readRates(value: unknown): TrafficRates | undefined {
  const traffic = record(record(value)?.traffic);
  const received = bytesOf(traffic?.received);
  const transmitted = bytesOf(traffic?.transmitted);
  return received === undefined || transmitted === undefined
    ? undefined
    : { down: received * 8, up: transmitted * 8 };
}

export interface TrafficSample {
  at: number;
  bps: number;
}

export const SPARK_WINDOW_MS = 5 * 60_000;
/** Defensive cap on the history length (5 min at ~5 s is ~60 samples). */
export const SPARK_MAX_SAMPLES = 120;

/**
 * Validates an untrusted `openPanel` payload (`{ traffic: [...] }`): keeps only entries with a
 * finite `at` and a finite non-negative `bps`, inside the window, newest `SPARK_MAX_SAMPLES`.
 */
export function readTrafficPayload(payload: unknown, now: number): TrafficSample[] {
  const traffic = record(payload)?.traffic;
  if (!Array.isArray(traffic)) return [];
  const samples: TrafficSample[] = [];
  for (const entry of traffic as unknown[]) {
    const item = record(entry);
    const at = item?.at;
    const bps = item?.bps;
    if (
      typeof at === 'number' &&
      Number.isFinite(at) &&
      typeof bps === 'number' &&
      Number.isFinite(bps) &&
      bps >= 0
    ) {
      samples.push({ at, bps });
    }
  }
  samples.sort((a, b) => a.at - b.at);
  pruneSamples(samples, now);
  return samples.slice(-SPARK_MAX_SAMPLES);
}
export const SPARK_WIDTH = 320;
export const SPARK_HEIGHT = 42;

/** Drops samples older than the window, in place. */
export function pruneSamples(samples: TrafficSample[], now: number): void {
  const cutoff = now - SPARK_WINDOW_MS;
  let drop = 0;
  while (drop < samples.length && (samples[drop]?.at ?? 0) < cutoff) drop++;
  samples.splice(0, drop);
}

/** SVG path data for the last five minutes, newest at the right edge. Needs two samples. */
export function sparkPaths(
  samples: readonly TrafficSample[],
  now: number,
): { line: string; area: string } | undefined {
  if (samples.length < 2) return undefined;
  const peak = Math.max(1, ...samples.map((s) => s.bps));
  const points = samples.map(({ at, bps }) => {
    const x = Math.min(
      SPARK_WIDTH,
      Math.max(0, (SPARK_WIDTH * (at - (now - SPARK_WINDOW_MS))) / SPARK_WINDOW_MS),
    );
    const y = SPARK_HEIGHT - 2 - (bps / peak) * (SPARK_HEIGHT - 6);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  const line = `M${points.join(' L')}`;
  const first = points[0]?.split(' ')[0] ?? '0';
  const last = points[points.length - 1]?.split(' ')[0] ?? '0';
  return {
    line,
    area: `${line} L${last} ${String(SPARK_HEIGHT)} L${first} ${String(SPARK_HEIGHT)}Z`,
  };
}

/** Runs a manifest exec; a rejection or throw is logged and never breaks the UI. */
export function runExec(ctx: Pick<ModuleContext, 'exec' | 'log'>, id: string): void {
  const fail = (error: unknown): void => {
    ctx.log.warn(`exec "${id}" failed: ${error instanceof Error ? error.message : String(error)}`);
  };
  try {
    ctx.exec(id).then(undefined, fail);
  } catch (error) {
    fail(error);
  }
}

// --- DOM helpers shared by panel and section ---

export function node<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** Five `<i>` bars; the first `segments(charge)` are filled. */
export function renderSegments(container: HTMLElement, charge: number | undefined): void {
  const doc = container.ownerDocument;
  const filled = segments(charge);
  container.replaceChildren(
    ...Array.from({ length: 5 }, (_, index) => node(doc, 'i', index < filled ? 'f' : undefined)),
  );
}

export function wifiIcon(icons: ModuleContext['icons'], info: NetworkInfo) {
  if (info.kind === 'ethernet') return icons.render('ethernet');
  if (info.kind === 'disconnected') return icons.render('wifi', { off: true });
  return icons.render('wifi', info.signal === undefined ? undefined : { level: info.signal / 100 });
}
