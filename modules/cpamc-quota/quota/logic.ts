/**
 * Pure logic of the quota module (PRD §10.5): defensive parsing of the
 * cpa-quota-api-extension responses and the view model derived from them.
 * No I/O, no timers, no zebar: everything receives its inputs as arguments.
 */

// ---------------------------------------------------------------------------
// User-facing strings (D15: English). Single place to translate/adjust.
// ---------------------------------------------------------------------------

export const LABELS = {
  windows: { weekly: 'Weekly' },
  states: {
    ok: 'OK',
    warning: 'Low',
    critical: 'Critical',
    degraded: 'Degraded',
    rate_limited: 'Rate limited',
    unauthorized: 'Unauthorized',
    forbidden: 'Forbidden',
    unavailable: 'Unavailable',
    disabled: 'Disabled',
    error: 'Error',
  },
  actions: {
    unauthorized: 'Sign in again in CPAMC. The plugin does not renew tokens.',
    forbidden: 'Access was denied. Check the account permissions in CPAMC.',
    rate_limited: 'Wait for the limit to reset; CPA will route around this account meanwhile.',
    unavailable: 'The account is unavailable in CPA. Check it in CPAMC.',
    degraded: 'Recent upstream failures. It still works; watch it or check the CPA logs.',
    disabled: 'Disabled in CPA. Enable it in CPAMC to use it.',
    errorAuth: 'Sign in again in CPAMC. The plugin does not renew tokens.',
    errorRateLimited: 'The provider is limiting requests. Try again later.',
    errorUpstream: 'The provider is failing. Try again later.',
    errorIncomplete: 'The credential is incomplete. Sign in again in CPAMC.',
    errorGeneric: 'Use "Check now"; if it persists, look at the CPA logs.',
  },
} as const;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface NotifyToggles {
  quotaCritical: boolean;
  rateLimited: boolean;
  unauthorized: boolean;
  degraded: boolean;
  recovery: boolean;
}

export interface QuotaSettings {
  warnBelow: number;
  criticalBelow: number;
  hidden: string[];
  notify: NotifyToggles;
}

/** Loose input accepted by the pure functions (settings come from the store). */
export interface QuotaSettingsInput {
  warnBelow?: number;
  criticalBelow?: number;
  hidden?: string[];
  notify?: Partial<NotifyToggles>;
}

export const DEFAULT_SETTINGS: QuotaSettings = {
  warnBelow: 25,
  criticalBelow: 10,
  hidden: [],
  notify: {
    quotaCritical: true,
    rateLimited: true,
    unauthorized: true,
    degraded: false,
    recovery: false,
  },
};

/** Fills defaults and discards invalid values; never throws. */
export function resolveSettings(input: unknown): QuotaSettings {
  const src = isRecord(input) ? input : {};
  const notifySrc = isRecord(src.notify) ? src.notify : {};
  const d = DEFAULT_SETTINGS;
  const pct = (v: unknown): number | null =>
    typeof v === 'number' && v > 0 && v <= 100 ? v : null;
  let warnBelow = pct(src.warnBelow) ?? d.warnBelow;
  let criticalBelow = pct(src.criticalBelow) ?? d.criticalBelow;
  if (criticalBelow >= warnBelow) {
    warnBelow = d.warnBelow;
    criticalBelow = d.criticalBelow;
  }
  const flag = (key: keyof NotifyToggles): boolean => {
    const v = notifySrc[key];
    return typeof v === 'boolean' ? v : d.notify[key];
  };
  return {
    warnBelow,
    criticalBelow,
    hidden: asArray(src.hidden).filter((v): v is string => typeof v === 'string'),
    notify: {
      quotaCritical: flag('quotaCritical'),
      rateLimited: flag('rateLimited'),
      unauthorized: flag('unauthorized'),
      degraded: flag('degraded'),
      recovery: flag('recovery'),
    },
  };
}

// ---------------------------------------------------------------------------
// Defensive helpers
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function isRecord(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function asBool(v: unknown): boolean {
  return v === true;
}
/** Valid timestamp string, or null. Go zero time ("0001-01-01…") counts as absent. */
function asTime(v: unknown): string | null {
  if (typeof v !== 'string' || v === '') return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) || ms <= 0 ? null : v;
}
function normProvider(v: unknown): string {
  const s = asString(v).trim().toLowerCase();
  return s === '' ? 'unknown' : s;
}

// ---------------------------------------------------------------------------
// Plugin response types and parsers
// ---------------------------------------------------------------------------

export interface PluginStatus {
  pluginId: string;
  version: string;
  cacheTtl: string;
  healthEnabled: boolean;
  hasSnapshot: boolean;
}

/** `null` when the payload is not a plugin /status document. */
export function parseStatus(raw: unknown): PluginStatus | null {
  if (!isRecord(raw)) return null;
  const pluginId = asString(raw.plugin_id);
  if (pluginId === '') return null;
  return {
    pluginId,
    version: asString(raw.version),
    cacheTtl: asString(raw.cache_ttl),
    healthEnabled: asBool(raw.health_enabled),
    hasSnapshot: asBool(raw.has_snapshot),
  };
}

/** Remaining percent 0–100 (never a fraction). */
export interface QuotaWindow {
  id: string;
  remainingPercent: number;
  resetAt: string | null;
  /** Length of the window when the plugin reports it. */
  windowSeconds: number | null;
}
export interface QuotaModel {
  model: string;
  remainingPercent: number;
  resetAt: string | null;
}
export interface QuotaBucket {
  window: string;
  remainingPercent: number;
  resetAt: string | null;
  description: string;
}
export interface QuotaGroup {
  displayName: string;
  buckets: QuotaBucket[];
}
export interface QuotaError {
  code: string;
  message: string;
  upstreamStatus: number | null;
}
export interface QuotaAccount {
  authIndex: string;
  provider: string;
  name: string;
  email: string;
  status: string;
  windows: QuotaWindow[];
  models: QuotaModel[];
  groups: QuotaGroup[];
  error: QuotaError | null;
}
export interface QuotasResponse {
  generatedAt: string | null;
  cached: boolean;
  cacheTtl: string;
  accounts: QuotaAccount[];
}

const clampPercent = (n: number): number => Math.min(100, Math.max(0, n));

/** remaining_percent, else 100 - used_percent, else null (bucket without data). */
function remainingOf(o: Json): number | null {
  const remaining =
    asNumber(o.remaining_percent) ??
    asNumber(o.remainingFraction) ??
    asNumber(o.remaining_fraction);
  if (remaining !== null) return clampPercent(remaining <= 1 ? remaining * 100 : remaining);
  const used = asNumber(o.used_percent);
  return used === null ? null : clampPercent(100 - used);
}

export function parseQuotas(raw: unknown): QuotasResponse {
  const root = isRecord(raw) ? raw : {};
  const accounts: QuotaAccount[] = [];
  for (const item of asArray(root.accounts)) {
    if (!isRecord(item)) continue;
    const name = asString(item.name);
    const authIndex = asString(item.auth_index) || name;
    if (authIndex === '') continue;
    const windows: QuotaWindow[] = [];
    for (const w of asArray(item.windows)) {
      if (!isRecord(w)) continue;
      const remainingPercent = remainingOf(w);
      const id = asString(w.id);
      if (remainingPercent === null || id === '') continue;
      windows.push({
        id,
        remainingPercent,
        resetAt: asTime(w.reset_at),
        windowSeconds: asNumber(w.window_seconds),
      });
    }
    const models: QuotaModel[] = [];
    for (const m of asArray(item.models)) {
      if (!isRecord(m)) continue;
      const remainingPercent = remainingOf(m);
      const model = asString(m.model);
      if (remainingPercent === null || model === '') continue;
      models.push({ model, remainingPercent, resetAt: asTime(m.reset_at) });
    }
    const groups: QuotaGroup[] = [];
    for (const rawGroup of asArray(item.groups ?? item.quota_groups)) {
      if (!isRecord(rawGroup)) continue;
      const displayName =
        asString(rawGroup.displayName) || asString(rawGroup.display_name) || 'Quota';
      const buckets: QuotaBucket[] = [];
      for (const rawBucket of asArray(rawGroup.buckets)) {
        if (!isRecord(rawBucket)) continue;
        const remainingPercent = remainingOf(rawBucket);
        const window =
          asString(rawBucket.window) || asString(rawBucket.id) || asString(rawBucket.label);
        if (remainingPercent === null || window === '') continue;
        buckets.push({
          window,
          remainingPercent,
          resetAt: asTime(rawBucket.resetTime ?? rawBucket.reset_time ?? rawBucket.reset_at),
          description: asString(rawBucket.description),
        });
      }
      if (buckets.length > 0) groups.push({ displayName, buckets });
    }
    const err = item.error;
    accounts.push({
      authIndex,
      provider: normProvider(item.provider),
      name,
      email: asString(item.email),
      status: asString(item.status),
      windows,
      models,
      groups,
      error: isRecord(err)
        ? {
            code: asString(err.code),
            message: asString(err.message),
            upstreamStatus: asNumber(err.upstream_status),
          }
        : null,
    });
  }
  return {
    generatedAt: asTime(root.generated_at),
    cached: asBool(root.cached),
    cacheTtl: asString(root.cache_ttl),
    accounts,
  };
}

export type HealthState =
  | 'healthy'
  | 'degraded'
  | 'rate_limited'
  | 'unauthorized'
  | 'forbidden'
  | 'unavailable'
  | 'disabled'
  | 'unknown';

const HEALTH_STATES: readonly HealthState[] = [
  'healthy',
  'degraded',
  'rate_limited',
  'unauthorized',
  'forbidden',
  'unavailable',
  'disabled',
];

export interface HealthAccount {
  authIndex: string;
  provider: string;
  state: HealthState;
  recentFailures: number;
  lastStatusCode: number | null;
  lastFailureAt: string | null;
  lastSuccessAt: string | null;
  nextRetryAfter: string | null;
}
export interface HealthResponse {
  generatedAt: string | null;
  accounts: HealthAccount[];
}

export function parseHealth(raw: unknown): HealthResponse {
  const root = isRecord(raw) ? raw : {};
  const accounts: HealthAccount[] = [];
  for (const item of asArray(root.accounts)) {
    if (!isRecord(item)) continue;
    const authIndex = asString(item.auth_index) || asString(item.name);
    if (authIndex === '') continue;
    const state = asString(item.state);
    accounts.push({
      authIndex,
      provider: normProvider(item.provider),
      state: (HEALTH_STATES as readonly string[]).includes(state)
        ? (state as HealthState)
        : 'unknown',
      recentFailures: asNumber(item.recent_failures) ?? 0,
      lastStatusCode: asNumber(item.last_status_code),
      lastFailureAt: asTime(item.last_failure_at),
      lastSuccessAt: asTime(item.last_success_at),
      nextRetryAfter: asTime(item.next_retry_after),
    });
  }
  return { generatedAt: asTime(root.generated_at), accounts };
}

// ---------------------------------------------------------------------------
// View model
// ---------------------------------------------------------------------------

export type AccountState =
  | 'ok'
  | 'warning'
  | 'critical'
  | 'degraded'
  | 'rate_limited'
  | 'unauthorized'
  | 'forbidden'
  | 'unavailable'
  | 'disabled'
  | 'error';

export interface QuotaBar {
  /** Stable id: the window id, or the family label of a model pool. */
  id: string;
  label: string;
  /** Remaining fraction 0–1. */
  remaining: number;
  resetAt: string | null;
  /** Models behind a grouped bar (tooltip); empty otherwise. */
  models: string[];
  /** Normalized CPA group heading; empty for legacy bars. */
  groupLabel: string;
  /** Provider/plugin description for the bucket, when supplied. */
  description: string;
}

export interface ErrorInfo {
  code: string;
  message: string;
  upstreamStatus: number | null;
  action: string;
}

export interface AccountCard {
  authIndex: string;
  provider: string;
  providerLabel: string;
  email: string;
  name: string;
  /** Own state (precedence: /health > thresholds > ok). */
  state: AccountState;
  severity: number;
  /** True when the card belongs in the "needs attention" group. */
  attention: boolean;
  /** Raw /health state, null when /health has no entry for the account. */
  health: HealthState | null;
  bars: QuotaBar[];
  /** Model ids without a family (internal ids): tooltip only, never bars nor state. */
  otherModels: string[];
  /** Lowest remaining fraction across bars, null without data. */
  minRemaining: number | null;
  error: ErrorInfo | null;
  action: string | null;
  /** next_retry_after while rate limited (pill "back HH:MM"). */
  retryAt: string | null;
  context: {
    lastStatusCode: number | null;
    lastSuccessAt: string | null;
    lastFailureAt: string | null;
    recentFailures: number;
  } | null;
}

export interface ProviderSummary {
  provider: string;
  label: string;
  count: number;
  /** First card in display order for this provider (most severe / lowest quota). */
  worst: AccountCard;
}

export interface HealthSummary {
  total: number;
  healthy: number;
  degraded: number;
  rateLimited: number;
  /** unauthorized + forbidden */
  unauthorized: number;
  unavailable: number;
  disabled: number;
  unknown: number;
}

export interface CacheInfo {
  generatedAt: string | null;
  cached: boolean;
  ageSeconds: number | null;
}

export interface QuotaViewModel {
  cards: AccountCard[];
  providers: ProviderSummary[];
  total: number;
  health: HealthSummary | null;
  cache: CacheInfo;
}

export interface ViewModelInput {
  quotas: QuotasResponse;
  health?: HealthResponse | null;
}

export interface ViewModelOptions {
  settings?: QuotaSettingsInput | undefined;
  /** Epoch milliseconds; injected so the function stays pure. */
  now: number;
}

const SEVERITY: Readonly<Record<AccountState, number>> = {
  unauthorized: 100,
  forbidden: 95,
  error: 90,
  rate_limited: 80,
  unavailable: 70,
  critical: 60,
  degraded: 50,
  warning: 20,
  ok: 10,
  disabled: 5,
};

const NO_ATTENTION: ReadonlySet<AccountState> = new Set(['ok', 'warning', 'disabled']);

const HEALTH_OVERRIDES: ReadonlySet<HealthState> = new Set([
  'unauthorized',
  'forbidden',
  'rate_limited',
  'unavailable',
  'degraded',
  'disabled',
]);

/** Turn an identifier into a readable label without a provider lookup. */
function titleCase(text: string): string {
  return text
    .split(/[-_\s]+/u)
    .filter((w) => w !== '')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function providerLabel(provider: string): string {
  return titleCase(provider) || titleCase('unknown');
}

/** Local part plus "@" (e.g. "miguel@"); used in notification texts. */
export function shortEmail(email: string): string {
  const at = email.indexOf('@');
  return at > 0 ? `${email.slice(0, at)}@` : email.trim();
}

const WEEK_S = 604_800;
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
};
const UNIT_SECONDS: Readonly<Record<string, number>> = {
  minute: 60,
  hour: 3600,
  day: 86_400,
  week: WEEK_S,
};

/** Reads a duration out of an id such as "five_hour" or "7_day"; null when it has none. */
function secondsFromId(id: string): number | null {
  const m = /^(\d+|[a-z]+)[_-]([a-z]+?)s?$/u.exec(id.toLowerCase());
  const unit = m?.[2] === undefined ? undefined : UNIT_SECONDS[m[2]];
  const count =
    m?.[1] === undefined ? undefined : /^\d+$/u.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
  return unit === undefined || count === undefined ? null : unit * count;
}

/** "5 h", "45 min", "1 h 30 min", "2 d", "Weekly". */
export function durationLabel(seconds: number): string {
  if (seconds === WEEK_S) return LABELS.windows.weekly;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes >= 1440 && minutes % 1440 === 0) return `${String(minutes / 1440)} d`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${String(m)} min`;
  return m === 0 ? `${String(h)} h` : `${String(h)} h ${String(m)} min`;
}

function windowBars(account: QuotaAccount): QuotaBar[] {
  return account.windows
    .map((w, index) => {
      const seconds = w.windowSeconds ?? secondsFromId(w.id);
      return { w, index, seconds };
    })
    .sort((a, b) => (a.seconds ?? Infinity) - (b.seconds ?? Infinity) || a.index - b.index)
    .map(({ w, seconds }) => ({
      id: w.id,
      label: seconds === null ? w.id : durationLabel(seconds),
      remaining: w.remainingPercent / 100,
      resetAt: w.resetAt,
      models: [],
      groupLabel: '',
      description: '',
    }));
}

function groupBars(account: QuotaAccount): QuotaBar[] {
  return account.groups.flatMap((group) =>
    group.buckets.map((bucket, index) => ({
      id: `${group.displayName}|${bucket.window}|${String(index)}`,
      label: bucket.window,
      remaining: bucket.remainingPercent / 100,
      resetAt: bucket.resetAt,
      models: [],
      groupLabel: group.displayName,
      description: bucket.description,
    })),
  );
}

/** Family of a model id: the text before the first "-" ("" when it has none, e.g. `chat_20706`). */
function modelFamily(model: string): string {
  const dash = model.indexOf('-');
  return dash > 0 ? titleCase(model.slice(0, dash)) : '';
}

/**
 * Bars of a `models[]` list, derived from the data only:
 * Models with the same remaining percent and reset are displayed together; each bar is labelled with the
 * distinct families of its members. Different reset times remain separate limits.
 * Ids without a family are never bars: they are returned apart for the tooltip.
 */
function modelBars(account: QuotaAccount): { bars: QuotaBar[]; others: string[] } {
  const others: string[] = [];
  const pools = new Map<string, QuotaModel[]>();
  for (const m of account.models) {
    if (modelFamily(m.model) === '') {
      others.push(m.model);
      continue;
    }
    // Matching reset plus family-pool values identify one displayed limit; different resets stay separate.
    const key = `${String(m.remainingPercent)}|${m.resetAt ?? ''}`;
    pools.set(key, [...(pools.get(key) ?? []), m]);
  }
  const bars: QuotaBar[] = [];
  for (const [key, list] of pools) {
    const separator = key.indexOf('|');
    const remaining = Number(key.slice(0, separator));
    const resetAt = key.slice(separator + 1) || null;
    const label = [...new Set(list.map((m) => modelFamily(m.model)))].sort().join(' · ');
    bars.push({
      id: `${label}|${resetAt ?? ''}|${String(remaining)}`,
      label,
      remaining: remaining / 100,
      resetAt,
      models: list.map((m) => m.model).sort(),
      groupLabel: '',
      description: '',
    });
  }
  bars.sort((a, b) => {
    const aReset = a.resetAt === null ? Number.POSITIVE_INFINITY : Date.parse(a.resetAt);
    const bReset = b.resetAt === null ? Number.POSITIVE_INFINITY : Date.parse(b.resetAt);
    return aReset - bReset || a.label.localeCompare(b.label);
  });
  return { bars, others: others.sort() };
}

function errorAction(code: string, status: number | null): string {
  const a = LABELS.actions;
  if (status === 401 || status === 403) return a.errorAuth;
  if (status === 429) return a.errorRateLimited;
  if (status !== null && status >= 500) return a.errorUpstream;
  if (code === 'credential_incomplete') return a.errorIncomplete;
  return a.errorGeneric;
}

function deriveState(
  health: HealthState | null,
  hasError: boolean,
  minPercent: number | null,
  settings: QuotaSettings,
): AccountState {
  if (health !== null && HEALTH_OVERRIDES.has(health)) return health as AccountState;
  if (hasError) return 'error';
  if (minPercent !== null) {
    if (minPercent < settings.criticalBelow) return 'critical';
    if (minPercent < settings.warnBelow) return 'warning';
  }
  return 'ok';
}

function compareCards(a: AccountCard, b: AccountCard): number {
  if (a.severity !== b.severity) return b.severity - a.severity;
  const qa = a.minRemaining ?? Number.POSITIVE_INFINITY;
  const qb = b.minRemaining ?? Number.POSITIVE_INFINITY;
  if (qa !== qb) return qa - qb;
  return (
    a.provider.localeCompare(b.provider) ||
    a.email.localeCompare(b.email) ||
    a.authIndex.localeCompare(b.authIndex)
  );
}

function summarizeHealth(accounts: HealthAccount[]): HealthSummary {
  const s: HealthSummary = {
    total: accounts.length,
    healthy: 0,
    degraded: 0,
    rateLimited: 0,
    unauthorized: 0,
    unavailable: 0,
    disabled: 0,
    unknown: 0,
  };
  for (const a of accounts) {
    if (a.state === 'healthy') s.healthy++;
    else if (a.state === 'degraded') s.degraded++;
    else if (a.state === 'rate_limited') s.rateLimited++;
    else if (a.state === 'unauthorized' || a.state === 'forbidden') s.unauthorized++;
    else if (a.state === 'unavailable') s.unavailable++;
    else if (a.state === 'disabled') s.disabled++;
    else s.unknown++;
  }
  return s;
}

export function buildViewModel(input: ViewModelInput, options: ViewModelOptions): QuotaViewModel {
  const settings = resolveSettings(options.settings);
  const hidden = new Set(settings.hidden);
  const healthByIndex = new Map<string, HealthAccount>();
  for (const h of input.health?.accounts ?? []) healthByIndex.set(h.authIndex, h);

  const visible = input.quotas.accounts.filter((a) => !hidden.has(a.authIndex));
  const cards = visible.map((account): AccountCard => {
    const h = healthByIndex.get(account.authIndex) ?? null;
    const health = h?.state ?? null;
    const models = modelBars(account);
    const bars =
      account.groups.length > 0 ? groupBars(account) : [...windowBars(account), ...models.bars];
    const minRemaining = bars.length > 0 ? Math.min(...bars.map((b) => b.remaining)) : null;
    const hasError = account.status === 'error';
    const state = deriveState(
      health,
      hasError,
      minRemaining === null ? null : minRemaining * 100,
      settings,
    );
    const error: ErrorInfo | null = hasError
      ? {
          code: account.error?.code ?? '',
          message: account.error?.message ?? '',
          upstreamStatus: account.error?.upstreamStatus ?? null,
          action: errorAction(account.error?.code ?? '', account.error?.upstreamStatus ?? null),
        }
      : null;
    const stateAction = (LABELS.actions as Readonly<Record<string, string>>)[state];
    return {
      authIndex: account.authIndex,
      provider: account.provider,
      providerLabel: providerLabel(account.provider),
      email: account.email,
      name: account.name,
      state,
      severity: SEVERITY[state],
      attention: !NO_ATTENTION.has(state),
      health,
      bars,
      otherModels: models.others,
      minRemaining,
      error,
      action: error?.action ?? stateAction ?? null,
      retryAt: state === 'rate_limited' ? (h?.nextRetryAfter ?? null) : null,
      context:
        h === null
          ? null
          : {
              lastStatusCode: h.lastStatusCode,
              lastSuccessAt: h.lastSuccessAt,
              lastFailureAt: h.lastFailureAt,
              recentFailures: h.recentFailures,
            },
    };
  });
  cards.sort(compareCards);

  const byProvider = new Map<string, ProviderSummary>();
  for (const card of cards) {
    const existing = byProvider.get(card.provider);
    if (existing) existing.count++;
    else
      byProvider.set(card.provider, {
        provider: card.provider,
        label: card.providerLabel,
        count: 1,
        worst: card,
      });
  }
  // Most severe first (the worst card of each provider), then alphabetical: no fixed list.
  const providers = [...byProvider.values()].sort(
    (a, b) => b.worst.severity - a.worst.severity || a.label.localeCompare(b.label),
  );

  const generatedAt = input.quotas.generatedAt;
  const ageSeconds =
    generatedAt === null
      ? null
      : Math.max(0, Math.round((options.now - Date.parse(generatedAt)) / 1000));

  return {
    cards,
    providers,
    total: cards.length,
    health: input.health
      ? summarizeHealth(input.health.accounts.filter((a) => !hidden.has(a.authIndex)))
      : null,
    cache: { generatedAt, cached: input.quotas.cached, ageSeconds },
  };
}
