/**
 * View helpers of the quota module: pure text and tone derivations on top of `logic.ts`.
 * Everything receives `now` as an argument; no DOM, no I/O.
 */
import {
  DEFAULT_SETTINGS,
  LABELS,
  buildViewModel,
  parseHealth,
  parseQuotas,
  shortEmail,
  type AccountCard,
  type AccountState,
  type HealthSummary,
  type QuotaSettingsInput,
  type QuotaViewModel,
} from './quota/logic';
import type { CacheEntry } from './data';

const pad = (n: number): string => String(n).padStart(2, '0');
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

// ---------------------------------------------------------------------------
// Time text
// ---------------------------------------------------------------------------

/** "2 h 12 min", "45 min" (at least 1 min). */
export function durationText(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${String(hours)} h ${pad(minutes % 60)} min` : `${String(minutes)} min`;
}

/** "12 min ago", "1 h ago", "3 d ago"; "just now" under a minute or in the future. */
export function agoText(at: number, now: number): string {
  const diff = now - at;
  if (diff < 60_000) return 'just now';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} h ago`;
  return `${String(Math.floor(hours / 24))} d ago`;
}

/** Popover header: age of the plugin's own cache ("cached 12 min ago"). */
export function ageText(ageSeconds: number | null): string | null {
  if (ageSeconds === null) return null;
  if (ageSeconds < 60) return 'cached just now';
  const minutes = Math.floor(ageSeconds / 60);
  if (minutes < 60) return `cached ${String(minutes)} min ago`;
  return `cached ${String(Math.floor(minutes / 60))} h ago`;
}

/** Clock time "16:42" in local time; empty for a missing timestamp. */
export function clockText(iso: string | null): string {
  if (iso === null) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "in 2 h 12 min" within a day, "Fri 19:30" beyond; empty when unknown. */
export function resetText(iso: string | null, now: number): string {
  if (iso === null) return '';
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const diff = at - now;
  if (diff <= 0) return 'reset due';
  if (diff < 86_400_000) return `in ${durationText(diff)}`;
  const d = new Date(at);
  return `${WEEKDAYS[d.getDay()] ?? ''} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

export type CardTone = '' | 'warn' | 'crit' | 'err';

/** Left accent of a card (artboard `.qcard.warn/.crit/.err`). */
export function cardTone(card: AccountCard): CardTone {
  switch (card.state) {
    case 'critical':
    case 'rate_limited':
    case 'unavailable':
      return 'crit';
    case 'unauthorized':
    case 'forbidden':
    case 'error':
      return 'err';
    case 'degraded':
    case 'warning':
      return 'warn';
    default:
      return '';
  }
}

export interface Pill {
  text: string;
  tone: 'fail' | 'warn' | 'off';
}

const PILL_TONE: Readonly<Record<AccountState, Pill['tone'] | null>> = {
  ok: null,
  warning: 'warn',
  degraded: 'warn',
  critical: 'fail',
  rate_limited: 'fail',
  unauthorized: 'fail',
  forbidden: 'fail',
  unavailable: 'fail',
  error: 'fail',
  disabled: 'off',
};

/** State pill of a card; `null` for OK (the artboard shows a green dot instead). */
export function pillFor(card: AccountCard): Pill | null {
  const tone = PILL_TONE[card.state];
  if (tone === null) return null;
  const label = LABELS.states[card.state];
  const back = card.state === 'rate_limited' ? clockText(card.retryAt) : '';
  return { text: back === '' ? label : `${label} · back ${back}`, tone };
}

export type BarLevel = '' | 'lo' | 'crit';

export function barLevel(
  remaining: number,
  thresholds: { warnBelow: number; criticalBelow: number },
): BarLevel {
  const percent = remaining * 100;
  if (percent < thresholds.criticalBelow) return 'crit';
  if (percent < thresholds.warnBelow) return 'lo';
  return '';
}

export function barText(remaining: number): string {
  const percent = Math.round(remaining * 100);
  return percent <= 0 ? 'Exhausted' : `${String(percent)} % left`;
}

/** One line from /health: "429 2 min ago · last success 1 h ago". */
export function contextLine(card: AccountCard, now: number): string {
  const ctx = card.context;
  if (ctx === null) return '';
  const parts: string[] = [];
  const failureAt = ctx.lastFailureAt === null ? NaN : Date.parse(ctx.lastFailureAt);
  if (ctx.lastStatusCode !== null && !Number.isNaN(failureAt)) {
    parts.push(`${String(ctx.lastStatusCode)} ${agoText(failureAt, now)}`);
  } else if (ctx.recentFailures > 0) {
    parts.push(
      `${String(ctx.recentFailures)} recent ${ctx.recentFailures === 1 ? 'failure' : 'failures'}`,
    );
  }
  const successAt = ctx.lastSuccessAt === null ? NaN : Date.parse(ctx.lastSuccessAt);
  if (!Number.isNaN(successAt)) parts.push(`last success ${agoText(successAt, now)}`);
  return parts.join(' · ');
}

const PALETTE = ['peach', 'teal', 'mauve', 'sky', 'pink'] as const;

/** Provider colour: a hash of the id onto a small palette of tokens (same id, same colour). */
export function providerColor(provider: string): string {
  let hash = 0;
  for (const ch of provider) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return `var(--axi-${PALETTE[hash % PALETTE.length] ?? 'peach'})`;
}

// ---------------------------------------------------------------------------
// Filters and health summary
// ---------------------------------------------------------------------------

export interface FilterOption {
  id: string;
  label: string;
  count: number;
}

export function filters(vm: QuotaViewModel): FilterOption[] {
  return [
    { id: 'all', label: 'All', count: vm.total },
    ...vm.providers.map((p) => ({ id: p.provider, label: p.label, count: p.count })),
  ];
}

/** Cards of a filter; an unknown id (e.g. the provider vanished) falls back to all. */
export function filterCards(vm: QuotaViewModel, id: string): AccountCard[] {
  if (id === 'all' || !vm.providers.some((p) => p.provider === id)) return vm.cards;
  return vm.cards.filter((c) => c.provider === id);
}

export interface HealthPart {
  text: string;
  tone: 'g' | 'y' | 'r' | 'd';
}

/** Header summary of /health ("4 healthy · 1 degraded · ..."): only non-zero parts. */
export function healthParts(health: HealthSummary | null): HealthPart[] {
  if (health === null) return [];
  const parts: HealthPart[] = [];
  const add = (n: number, text: string, tone: HealthPart['tone']): void => {
    if (n > 0) parts.push({ text: `${String(n)} ${text}`, tone });
  };
  add(health.healthy, 'healthy', 'g');
  add(health.degraded, 'degraded', 'y');
  add(health.rateLimited, 'rate limited', 'r');
  add(health.unauthorized, 'unauthorized', 'r');
  add(health.unavailable, 'unavailable', 'r');
  add(health.disabled, 'disabled', 'd');
  add(health.unknown, 'unknown', 'd');
  return parts;
}

// ---------------------------------------------------------------------------
// Chip
// ---------------------------------------------------------------------------

export type ChipTone = 'ok' | 'warning' | 'critical';

/** Colour of the chip icon: the worst account decides (cards are sorted by severity). */
export function chipTone(vm: QuotaViewModel): ChipTone {
  const worst = vm.cards[0];
  if (worst === undefined) return 'ok';
  switch (cardTone(worst)) {
    case 'crit':
    case 'err':
      return 'critical';
    case 'warn':
      return 'warning';
    default:
      return 'ok';
  }
}

const plural = (n: number): string => (n === 1 ? 'account' : 'accounts');

/** Tooltip / aria-label of the chip. Emails are shortened (privacy). */
export function chipSummary(vm: QuotaViewModel): string {
  const worst = vm.cards[0];
  if (worst === undefined) return 'AI quotas: no accounts';
  if (worst.state === 'ok') return `AI quotas: all ${String(vm.total)} ${plural(vm.total)} OK`;
  const who = `${worst.providerLabel} ${shortEmail(worst.email)}`.trim();
  return `AI quotas: ${who} ${LABELS.states[worst.state]} — ${String(vm.total)} ${plural(vm.total)}`;
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

export interface SummaryRow {
  authIndex: string;
  provider: string;
  /** CSS colour of the provider dot. */
  color: string;
  /** Short email (privacy). */
  who: string;
  pill: Pill | null;
  /** Lowest remaining with its window label ("5 h 11 %"); empty without bars. */
  value: string;
  level: BarLevel;
}

/** Sidebar: one compact row per account, in card order. */
export function summaryRows(
  vm: QuotaViewModel,
  thresholds: { warnBelow: number; criticalBelow: number } = DEFAULT_SETTINGS,
): SummaryRow[] {
  return vm.cards.map((card) => {
    const lowest = card.bars.reduce<(typeof card.bars)[number] | null>(
      (acc, bar) => (acc === null || bar.remaining < acc.remaining ? bar : acc),
      null,
    );
    return {
      authIndex: card.authIndex,
      provider: card.provider,
      color: providerColor(card.provider),
      who: shortEmail(card.email) || card.authIndex,
      pill: pillFor(card),
      value:
        lowest === null ? '' : `${lowest.label} ${String(Math.round(lowest.remaining * 100))} %`,
      level: lowest === null ? '' : barLevel(lowest.remaining, thresholds),
    };
  });
}

// ---------------------------------------------------------------------------
// Cache entry → view model
// ---------------------------------------------------------------------------

/** Builds the view model of a cache entry; tolerates any garbage inside it. */
export function toViewModel(
  entry: CacheEntry,
  settings: QuotaSettingsInput | undefined,
  now: number,
): QuotaViewModel {
  return buildViewModel(
    {
      quotas: parseQuotas(entry.quotas),
      health: entry.health === null ? null : parseHealth(entry.health),
    },
    { settings, now },
  );
}
