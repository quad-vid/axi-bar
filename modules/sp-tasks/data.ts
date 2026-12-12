/**
 * Data layer of the Super Productivity tasks module: the Local REST API client over `ctx.http`
 * (a native-helper origin, docs/adr/0001), the cache shared between windows through `localStorage`,
 * the back-off while SP is down and the per-day ignore list. No timers and no `fetch`.
 */
import type { HttpResponse, ModuleContext } from '../../core/sdk/types';
import {
  addIgnored,
  ignoredFor,
  parseStatus,
  parseTasks,
  type SpTask,
  type TaskPatch,
} from './model';

export const ORIGIN = 'http://127.0.0.1:3876';
export const SECRET_NAME = 'sp-api-token';
export const CACHE_KEY = 'axi-bar:sp-tasks:cache';
export const IGNORED_KEY = 'axi-bar:sp-tasks:ignored';
/** A window skips its read when another one tried within this share of the interval. */
export const CACHE_SHARE = 0.8;
/** `todayStr` is re-read this often (SP 20.0.0 does not send it; newer versions do). */
export const STATUS_EVERY_MS = 3_600_000;
/** Waits after 1, 2 and 3+ consecutive failures (SP closed or its API off). */
export const BACKOFF_MS = [60_000, 120_000, 300_000] as const;
/** The popover re-reads on open when the data is older than this. */
export const FRESH_ON_OPEN_MS = 10_000;

// ---------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------

export type FailureCode = 'token' | 'unauthorized' | 'disabled' | 'not_ready' | 'offline' | 'error';

/** User-facing reasons (D15: English). */
export const FAILURE_TEXT: Record<FailureCode, string> = {
  token: "Turn on Super Productivity's local REST API (Settings → Misc)",
  unauthorized: 'Super Productivity rejected the access token',
  disabled: "Super Productivity's local REST API is off (Settings → Misc)",
  not_ready: 'Super Productivity is starting',
  offline: 'Super Productivity is not running',
  error: 'Could not read Super Productivity',
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The SP error code of a `{ ok: false, error: { code } }` body, if any. */
function spCode(data: unknown): string | null {
  if (!isRecord(data) || !isRecord(data.error)) return null;
  return typeof data.error.code === 'string' ? data.error.code : null;
}

export function classify(res: HttpResponse<unknown>): FailureCode {
  if (res.error === 'secret_missing') return 'token';
  if (res.status === 401) return 'unauthorized';
  if (res.status === 503) {
    const code = spCode(res.data);
    if (code === 'API_DISABLED') return 'disabled';
    if (code === 'APP_NOT_READY') return 'not_ready';
  }
  if (res.error === 'network' || res.error === 'timeout') return 'offline';
  return 'error';
}

// ---------------------------------------------------------------------------
// Shared cache (localStorage; Zebar widgets share one origin)
// ---------------------------------------------------------------------------

export interface CacheEntry {
  /** Last successful read (0 = never). */
  at: number;
  tasks: SpTask[];
  todayStr: string | null;
  statusAt: number;
  /** Last attempt, successful or not: written first, so other windows skip theirs. */
  tried: number;
  failure: FailureCode | null;
  failures: number;
}

export const EMPTY: CacheEntry = {
  at: 0,
  tasks: [],
  todayStr: null,
  statusAt: 0,
  tried: 0,
  failure: null,
  failures: 0,
};

const FAILURES: readonly FailureCode[] = [
  'token',
  'unauthorized',
  'disabled',
  'not_ready',
  'offline',
  'error',
];

function storage(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export function readCache(): CacheEntry | null {
  try {
    const raw = storage()?.getItem(CACHE_KEY);
    if (raw === null || raw === undefined || raw === '') return null;
    const v: unknown = JSON.parse(raw);
    if (!isRecord(v)) return null;
    return {
      at: num(v.at),
      tasks: parseTasks(v.tasks),
      todayStr: parseStatus({ ok: true, data: { todayStr: v.todayStr } }).todayStr,
      statusAt: num(v.statusAt),
      tried: num(v.tried),
      failure: FAILURES.find((f) => f === v.failure) ?? null,
      failures: Math.floor(num(v.failures)),
    };
  } catch {
    return null;
  }
}

export function writeCache(entry: CacheEntry): void {
  try {
    storage()?.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Storage full or blocked: each window reads for itself.
  }
}

/** Updates written by other windows of the pack. */
export function watchCache(win: Window | null, receive: (entry: CacheEntry) => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== CACHE_KEY && event.key !== IGNORED_KEY) return;
    receive(readCache() ?? EMPTY);
  };
  win?.addEventListener('storage', onStorage);
  return () => {
    win?.removeEventListener('storage', onStorage);
  };
}

/** Whether a read is due: on interval, or after the back-off while SP fails. */
export function isDue(entry: CacheEntry, now: number, refreshMs: number): boolean {
  if (entry.tried === 0 || now < entry.tried) return true;
  const wait =
    entry.failure === null
      ? refreshMs * CACHE_SHARE
      : BACKOFF_MS[Math.min(Math.max(entry.failures, 1), BACKOFF_MS.length) - 1]!;
  return now - entry.tried >= wait;
}

// ---------------------------------------------------------------------------
// Today and the ignore list (D3)
// ---------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, '0');

/** Local calendar day `YYYY-MM-DD`. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** SP's logical day when it sends one, else the local date. */
export function dayOf(entry: CacheEntry, now: number): string {
  return entry.todayStr ?? localDay(now);
}

/** Today's tasks from the cache: nothing when the last good read was another day. */
export function todaysTasks(entry: CacheEntry, now: number): SpTask[] {
  if (entry.at === 0) return [];
  if (entry.todayStr === null && localDay(entry.at) !== localDay(now)) return [];
  return entry.tasks;
}

function readIgnoredState(): unknown {
  try {
    const raw = storage()?.getItem(IGNORED_KEY);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function readIgnored(day: string): string[] {
  return ignoredFor(readIgnoredState(), day);
}

export function ignore(day: string, id: string): string[] {
  const next = addIgnored(readIgnoredState(), day, id);
  try {
    storage()?.setItem(IGNORED_KEY, JSON.stringify(next));
  } catch {
    // Without storage the task stays visible: nothing breaks.
  }
  return next.ids;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface PatchResult {
  /** Patches applied, in order, before the first failure. */
  applied: number;
  failure: FailureCode | null;
}

export interface SpClient {
  /** Reads `GET /tasks?tagId=TODAY` when due (or `force`) and returns the current shared entry. */
  refresh(options?: { force?: boolean }): Promise<CacheEntry>;
  /** Sends the patches one by one (`PATCH /tasks/:id`) and stops at the first failure. */
  patch(patches: readonly TaskPatch[]): Promise<PatchResult>;
}

export interface ClientDeps {
  http: ModuleContext['http'];
  log: Pick<ModuleContext['log'], 'warn'>;
  now?: () => number;
  /** Current `refreshSeconds` in ms. */
  refreshMs: () => number;
}

export function createClient(deps: ClientDeps): SpClient {
  const now = deps.now ?? Date.now;
  // Only the route and a code are logged, never a body or a title.
  const warn = (route: string, res: HttpResponse<unknown>): void => {
    deps.log.warn(`sp-tasks: ${route} failed (${res.error ?? `http_${String(res.status)}`})`);
  };

  return {
    async refresh(options = {}) {
      const t = now();
      let entry = readCache() ?? EMPTY;
      if (options.force !== true && !isDue(entry, t, deps.refreshMs())) return entry;
      entry = { ...entry, tried: t };
      writeCache(entry);

      const res = await deps.http({
        url: `${ORIGIN}/tasks`,
        query: { tagId: 'TODAY' },
        secret: SECRET_NAME,
      });
      if (!res.ok) {
        warn('tasks', res);
        entry = { ...entry, failure: classify(res), failures: entry.failures + 1 };
        writeCache(entry);
        return entry;
      }

      let { todayStr, statusAt } = entry;
      if (t - statusAt >= STATUS_EVERY_MS) {
        const status = await deps.http({ url: `${ORIGIN}/status`, secret: SECRET_NAME });
        if (status.ok) todayStr = parseStatus(status.data).todayStr;
        else warn('status', status);
        statusAt = t;
      }
      entry = {
        at: t,
        tasks: parseTasks(res.data),
        todayStr,
        statusAt,
        tried: t,
        failure: null,
        failures: 0,
      };
      writeCache(entry);
      return entry;
    },

    async patch(patches) {
      let applied = 0;
      for (const { id, ...body } of patches) {
        const res = await deps.http({
          url: `${ORIGIN}/tasks/${encodeURIComponent(id)}`,
          method: 'PATCH',
          secret: SECRET_NAME,
          body,
        });
        if (!res.ok) {
          warn('patch', res);
          return { applied, failure: classify(res) };
        }
        applied += 1;
      }
      return { applied, failure: null };
    },
  };
}
