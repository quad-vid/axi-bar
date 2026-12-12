/**
 * Data layer of the quota module: the CPA plugin client over `ctx.http`, the cache and the
 * "Check now" cooldown shared between windows through `localStorage`, and failure reasons.
 * No timers and no `fetch`; everything goes through the injected `ctx.http`.
 */
import type { HttpResponse, ModuleContext } from '../../core/sdk/types';
import { parseStatus } from './quota/logic';

export const DEFAULT_BASE =
  'http://127.0.0.1:8317/v0/management/plugins/cpa-quota-api-extension/v1';
export const SECRET_NAME = 'cpa-management-key';
export const CACHE_KEY = 'axi-bar:cpamc-quota:cache';
export const COOLDOWN_KEY = 'axi-bar:cpamc-quota:cooldown';
export const COOLDOWN_MS = 60_000;
export const MIN_REFRESH_S = 60;
export const MAX_REFRESH_S = 900;
export const DEFAULT_REFRESH_S = 120;
/** A window skips its fetch when another stored a result newer than this share of the interval. */
export const CACHE_SHARE = 0.8;

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export interface QuotaConfig {
  base: string;
  refreshMs: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Connection settings with defaults; never throws. */
export function readConfig(settings: unknown): QuotaConfig {
  const src = isRecord(settings) ? settings : {};
  const url = typeof src.baseUrl === 'string' ? src.baseUrl.trim().replace(/\/+$/u, '') : '';
  const seconds =
    typeof src.refreshSeconds === 'number' && Number.isFinite(src.refreshSeconds)
      ? Math.min(MAX_REFRESH_S, Math.max(MIN_REFRESH_S, Math.round(src.refreshSeconds)))
      : DEFAULT_REFRESH_S;
  return { base: url === '' ? DEFAULT_BASE : url, refreshMs: seconds * 1000 };
}

// ---------------------------------------------------------------------------
// Shared cache and cooldown (localStorage; Zebar widgets share one origin)
// ---------------------------------------------------------------------------

export interface CacheEntry {
  at: number;
  quotas: unknown;
  health: unknown;
}

function storage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readCache(): CacheEntry | null {
  try {
    const raw = storage()?.getItem(CACHE_KEY);
    if (raw === null || raw === undefined || raw === '') return null;
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || typeof value.at !== 'number' || !Number.isFinite(value.at)) return null;
    if (!('quotas' in value) || value.quotas === null || value.quotas === undefined) return null;
    return { at: value.at, quotas: value.quotas, health: value.health ?? null };
  } catch {
    return null;
  }
}

/** Updates published by other widgets of the same pack. */
export function watchCache(win: Window | null, receive: (entry: CacheEntry) => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== CACHE_KEY) return;
    const entry = readCache();
    if (entry) receive(entry);
  };
  win?.addEventListener('storage', onStorage);
  return () => win?.removeEventListener('storage', onStorage);
}

export function writeCache(entry: CacheEntry): void {
  try {
    storage()?.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Storage full or blocked: windows just fetch for themselves.
  }
}

export function clearCache(): void {
  try {
    storage()?.removeItem(CACHE_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** Remaining "Check now" cooldown in ms (0 when ready). Clamped so a bad clock cannot lock it. */
export function cooldownRemainingMs(): number {
  try {
    const until = Number(storage()?.getItem(COOLDOWN_KEY));
    if (!Number.isFinite(until) || until <= 0) return 0;
    return Math.min(COOLDOWN_MS, Math.max(0, until - Date.now()));
  } catch {
    return 0;
  }
}

export function startCooldown(): void {
  try {
    storage()?.setItem(COOLDOWN_KEY, String(Date.now() + COOLDOWN_MS));
  } catch {
    // Without storage the cooldown only holds in this window (the button state).
  }
}

// ---------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------

export interface Failure {
  /** `secret_missing`, `http_401`, `http_404`, `network`, `bad_status`, ... */
  code: string;
  /** Human text for the tooltip / aria-label / panel. */
  reason: string;
}

function hostOf(base: string): string {
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
}

export function describeFailure(code: string, base: string): Failure {
  const host = hostOf(base);
  let reason: string;
  switch (code) {
    case 'secret_missing':
      reason = 'Save the CPA management key: see Settings → cpamc-quota';
      break;
    case 'http_401':
      reason = 'CPA rejected the management key (401): check it in Settings → cpamc-quota';
      break;
    case 'http_403':
      reason = 'CPA denied access (403): check the management key and allow-remote in CPA';
      break;
    case 'http_404':
      reason =
        'Quota plugin not found (404): enable cpa-quota-api-extension in CPA and check the URL';
      break;
    case 'bad_status':
      reason =
        'The CPA URL does not answer as cpa-quota-api-extension: check Settings → cpamc-quota';
      break;
    case 'timeout':
    case 'network':
      reason = `CPA is not reachable at ${host}`;
      break;
    case 'forbidden_origin':
      reason = `The CPA URL is outside the allowed origin (${host}): use the default or declare it`;
      break;
    case 'invalid_request':
      reason = 'Invalid CPA URL: check Settings → cpamc-quota';
      break;
    default: {
      const http = /^http_(\d{3})$/u.exec(code);
      reason = http ? `CPA error ${http[1] ?? ''}` : `CPA request failed (${code})`;
    }
  }
  return { code, reason };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export type ReadResult =
  { ok: true; entry: CacheEntry; fromCache: boolean } | { ok: false; failure: Failure };

export type CheckResult = ReadResult | { ok: false; cooling: number; failure?: undefined };

export interface QuotaClient {
  /**
   * `/quotas` + `/health` (plus `/status` at startup and after a failure). With `maxAgeMs`, a
   * shared cache entry younger than that is returned without any request.
   */
  read(options?: { maxAgeMs?: number }): Promise<ReadResult>;
  /** "Check now": `/quotas?refresh=true` + `/health`, behind the shared 60 s cooldown. */
  checkNow(): Promise<CheckResult>;
}

export interface ClientDeps {
  http: ModuleContext['http'];
  log: Pick<ModuleContext['log'], 'warn'>;
}

/** Health failures that do not make the quotas unusable: the cards render without /health. */
const HEALTH_TOLERATED = /^http_(?!401$|403$)\d{3}$/u;

export function createClient(deps: ClientDeps, getConfig: () => QuotaConfig): QuotaClient {
  let statusChecked = false;

  const get = (path: string, query?: Record<string, string>): Promise<HttpResponse<unknown>> =>
    deps.http({
      url: `${getConfig().base}/${path}`,
      secret: SECRET_NAME,
      ...(query ? { query } : {}),
    });

  // Only the route and the error code are logged, never a response body.
  const failed = (route: string, code: string): Failure => {
    deps.log.warn(`cpamc-quota: ${route} failed (${code})`);
    return describeFailure(code, getConfig().base);
  };

  async function probeStatus(): Promise<Failure | null> {
    const res = await get('status');
    if (!res.ok) return failed('status', res.error ?? `http_${String(res.status)}`);
    if (parseStatus(res.data) === null) return failed('status', 'bad_status');
    statusChecked = true;
    return null;
  }

  async function fetchPair(quotasQuery?: Record<string, string>): Promise<ReadResult> {
    const [quotas, health] = await Promise.all([get('quotas', quotasQuery), get('health')]);
    if (!quotas.ok) {
      statusChecked = false;
      return {
        ok: false,
        failure: failed('quotas', quotas.error ?? `http_${String(quotas.status)}`),
      };
    }
    let healthData: unknown = null;
    if (health.ok) healthData = health.data;
    else {
      const code = health.error ?? `http_${String(health.status)}`;
      if (!HEALTH_TOLERATED.test(code)) {
        statusChecked = false;
        return { ok: false, failure: failed('health', code) };
      }
      failed('health', code);
    }
    const entry: CacheEntry = { at: Date.now(), quotas: quotas.data, health: healthData };
    writeCache(entry);
    return { ok: true, entry, fromCache: false };
  }

  return {
    async read(options = {}) {
      const cached = readCache();
      if (options.maxAgeMs !== undefined && cached) {
        const age = Date.now() - cached.at;
        if (age >= 0 && age < options.maxAgeMs) return { ok: true, entry: cached, fromCache: true };
      }
      if (!statusChecked) {
        const failure = await probeStatus();
        if (failure) return { ok: false, failure };
      }
      return fetchPair();
    },

    async checkNow() {
      const cooling = cooldownRemainingMs();
      if (cooling > 0) return { ok: false, cooling };
      startCooldown();
      return fetchPair({ refresh: 'true' });
    },
  };
}
