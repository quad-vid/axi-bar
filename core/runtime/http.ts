// `ctx.http` (PRD §5, §7.5): origin allow-list, optional bearer secret, timeout, per-module
// concurrency cap and normalized errors. `fetch` is injected; headers and secrets never leave here.
// Origins in `permissions.httpNative` go through the native helper (`axi.ps1 http`) instead: the
// helper reads the token itself, so it never reaches the webview (docs/tasks-design.md §4.1).
import type { SecretRead, SecretStore } from '../secrets/store';
import type { HttpRequest, HttpResponse } from '../sdk/types';
import { maskSecrets } from './mask';
import { realTimers, type Timers } from './timers';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const DEFAULT_TIMEOUT_MS = 10000;
export const MAX_TIMEOUT_MS = 30000;
export const MAX_CONCURRENT = 4;
export const MAX_QUEUED = 32;
export const MAX_RESPONSE_BYTES = 1024 * 1024;
/** Same caps as `bin/AxiHttp.psm1` and the `sync` rule. */
export const NATIVE_BODY_MAX = 8000;
const NATIVE_TARGET = /^https?:\/\/[^/]+\/[A-Za-z0-9._~%/?&=:,+-]{0,2000}$/u;
const NATIVE_ERRORS = new Set([
  'timeout',
  'network',
  'too_large',
  'secret_missing',
  'forbidden_origin',
  'forbidden_secret',
]);

/** Runs `axi.ps1 http <args>` and resolves with its exit code and stdout. */
export type NativeHelper = (args: readonly string[]) => Promise<{ code: number; stdout: string }>;

export interface HttpClientDeps {
  moduleId: string;
  /** `permissions.http`; normalized with `new URL(o).origin` (invalid entries are ignored with a warning). */
  origins: readonly string[];
  /** `permissions.secrets`. */
  secretNames: readonly string[];
  secrets?: Pick<SecretStore, 'get' | 'invalidate'> | undefined;
  fetch: FetchLike;
  /** `permissions.httpNative` (each also in `origins`): requests to these use `helper`, never `fetch`. */
  nativeOrigins?: readonly string[];
  helper?: NativeHelper | undefined;
  timers?: Pick<Timers, 'setTimeout' | 'clearTimeout'>;
  log: { warn(message: string): void };
  maxConcurrent?: number;
  maxQueued?: number;
  maxResponseBytes?: number;
}

export type HttpClient = <T = unknown>(req: HttpRequest) => Promise<HttpResponse<T>>;

const fail = <T>(error: string, status = 0): HttpResponse<T> => ({
  status,
  ok: false,
  data: null,
  error,
});

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function clampTimeout(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(value, MAX_TIMEOUT_MS);
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads at most `max` bytes of text; `null` when the body is bigger. */
async function readCapped(res: Response, max: number): Promise<string | null> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    void res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) {
    const text = await res.text();
    return new TextEncoder().encode(text).length > max ? null : text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return new TextDecoder().decode(all);
}

/** Status + body text → response: JSON parsed, non-2xx as `http_<code>`, 2xx non-JSON as `invalid_json`. */
function fromText<T>(status: number, text: string): HttpResponse<T> {
  const parsed =
    text === '' || status === 204 ? { ok: true as const, value: null } : parseJson(text);
  if (status < 200 || status > 299) {
    return {
      status,
      ok: false,
      data: parsed.ok ? (parsed.value as T | null) : null,
      error: `http_${String(status)}`,
    };
  }
  if (!parsed.ok) return fail('invalid_json', status);
  return { status, ok: true, data: parsed.value as T | null };
}

/** UTF-8 → base64 (the helper takes the body as one argument). */
function toBase64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const redact = (text: string, token: string | undefined): string =>
  token === undefined || token === '' ? text : text.split(token).join('[redacted]');

export function normalizeOrigins(
  origins: readonly string[],
  warn: (message: string) => void,
): Set<string> {
  const out = new Set<string>();
  for (const raw of origins) {
    try {
      const { origin, protocol } = new URL(raw);
      if (protocol !== 'http:' && protocol !== 'https:') throw new Error('scheme');
      out.add(origin);
    } catch {
      warn(`ignoring invalid permissions.http entry ${JSON.stringify(String(raw).slice(0, 80))}`);
    }
  }
  return out;
}

export function createHttpClient(deps: HttpClientDeps): HttpClient {
  const timers = deps.timers ?? realTimers;
  const limit = deps.maxConcurrent ?? MAX_CONCURRENT;
  const maxQueued = deps.maxQueued ?? MAX_QUEUED;
  const maxBytes = deps.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const prefix = `[${deps.moduleId}] ctx.http`;
  const origins = normalizeOrigins(deps.origins, (m) => {
    deps.log.warn(`${prefix} ${m}`);
  });
  const native = normalizeOrigins(deps.nativeOrigins ?? [], (m) => {
    deps.log.warn(`${prefix} httpNative: ${m}`);
  });
  let active = 0;
  const waiting: (() => void)[] = [];
  const acquire = (): Promise<void> | null => {
    if (active < limit) {
      active++;
      return Promise.resolve();
    }
    if (waiting.length >= maxQueued) return null;
    return new Promise((resolve) => waiting.push(resolve));
  };
  // A released slot goes straight to the next waiter (`active` stays).
  const release = (): void => {
    const next = waiting.shift();
    if (next) next();
    else active--;
  };
  // Re-reads in flight after a 401, so concurrent 401s do not invalidate again.
  const rereads = new Map<string, Promise<SecretRead>>();

  async function send<T>(
    url: string,
    method: string,
    body: string | undefined,
    token: string | undefined,
    timeoutMs: number,
  ): Promise<HttpResponse<T>> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = timers.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const headers: Record<string, string> = {};
      if (token !== undefined) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const init: RequestInit = {
        method,
        headers,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        // A redirect could carry the Authorization header to another origin.
        redirect: 'error',
      };
      if (body !== undefined) init.body = body;
      const res = await deps.fetch(url, init);
      const raw = await readCapped(res, maxBytes);
      if (raw === null) return fail('too_large', res.status);
      // The server may echo the token back: scrub the exact value before anything parses it.
      return fromText<T>(res.status, redact(raw, token).trim());
    } catch (error) {
      if (!timedOut) {
        const reason =
          error instanceof Error ? maskSecrets(redact(error.message, token)) : 'unknown';
        deps.log.warn(`${prefix} network error: ${reason}`);
      }
      return fail(timedOut ? 'timeout' : 'network');
    } finally {
      timers.clearTimeout(timer);
    }
  }

  async function sendNative<T>(
    url: string,
    method: string,
    body: string | undefined,
    secret: string | undefined,
  ): Promise<HttpResponse<T>> {
    const helper = deps.helper;
    if (!helper) return fail('not_available');
    if (!NATIVE_TARGET.test(url)) {
      deps.log.warn(`${prefix} url not allowed for the native helper`);
      return fail('invalid_request');
    }
    const args = [deps.moduleId, method, url, secret ?? '-'];
    if (body !== undefined) {
      const encoded = toBase64(body);
      if (encoded.length > NATIVE_BODY_MAX) return fail('too_large');
      args.push(encoded);
    }
    let out: { code: number; stdout: string };
    try {
      out = await helper(args);
    } catch (error) {
      deps.log.warn(
        `${prefix} native helper failed: ${error instanceof Error ? maskSecrets(error.message) : 'error'}`,
      );
      return fail('network');
    }
    const parsed = out.code === 0 ? parseJson(out.stdout.trim()) : { ok: false as const };
    const value = parsed.ok ? parsed.value : undefined;
    if (!isRecord(value) || typeof value.status !== 'number') {
      deps.log.warn(`${prefix} native helper answered exit ${String(out.code)} without a result`);
      return fail('network');
    }
    if (value.status === 0) {
      const error =
        typeof value.error === 'string' && NATIVE_ERRORS.has(value.error) ? value.error : 'network';
      return fail(error);
    }
    const text = typeof value.body === 'string' ? value.body : '';
    if (new TextEncoder().encode(text).length > maxBytes) return fail('too_large', value.status);
    return fromText<T>(value.status, text.trim());
  }

  async function refresh(name: string): Promise<SecretRead> {
    let pending = rereads.get(name);
    if (!pending) {
      const secrets = deps.secrets;
      if (!secrets) return { ok: false, error: 'secret_missing' };
      secrets.invalidate(name);
      pending = secrets.get(name).finally(() => {
        rereads.delete(name);
      });
      rereads.set(name, pending);
    }
    return pending;
  }

  async function execute<T>(input: unknown): Promise<HttpResponse<T>> {
    if (!isRecord(input) || typeof input.url !== 'string') return fail('invalid_request');
    const req = input as unknown as HttpRequest;
    if (
      req.method !== undefined &&
      req.method !== 'GET' &&
      req.method !== 'POST' &&
      req.method !== 'PATCH'
    ) {
      return fail('invalid_request');
    }
    if (req.secret !== undefined && typeof req.secret !== 'string') return fail('invalid_request');
    if (req.query !== undefined) {
      if (!isRecord(req.query) || Object.values(req.query).some((v) => typeof v !== 'string')) {
        return fail('invalid_request');
      }
    }
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      deps.log.warn(`${prefix} invalid url`);
      return fail('forbidden_origin');
    }
    if (url.username !== '' || url.password !== '' || !origins.has(url.origin)) {
      deps.log.warn(`${prefix} origin "${url.origin}" is not declared in permissions.http`);
      return fail('forbidden_origin');
    }
    for (const [key, value] of Object.entries(req.query ?? {})) url.searchParams.append(key, value);

    const method = req.method ?? 'GET';
    let body: string | undefined;
    if (method !== 'GET' && req.body !== undefined) {
      try {
        body = JSON.stringify(req.body) as string | undefined; // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- returns undefined for functions/symbols
      } catch {
        return fail('invalid_request');
      }
      if (body === undefined) return fail('invalid_request');
    }

    const secret = req.secret;
    if (secret !== undefined && !deps.secretNames.includes(secret)) {
      deps.log.warn(`${prefix} secret "${secret}" is not declared in permissions.secrets`);
      return fail('forbidden_secret');
    }
    if (native.has(url.origin)) return sendNative<T>(url.href, method, body, secret);

    let token: string | undefined;
    if (secret !== undefined) {
      const read = await deps.secrets?.get(secret);
      if (!read?.ok) return fail('secret_missing');
      token = read.value;
    }

    const timeoutMs = clampTimeout(req.timeoutMs);
    const res = await send<T>(url.href, method, body, token, timeoutMs);
    if (res.status === 401 && secret !== undefined && token !== undefined && deps.secrets) {
      const again = await refresh(secret);
      if (!again.ok) return fail('secret_missing');
      // Same value: the key itself is wrong, retrying cannot help.
      if (again.value === token) return res;
      return send<T>(url.href, method, body, again.value, timeoutMs);
    }
    return res;
  }

  return async <T = unknown>(req: HttpRequest): Promise<HttpResponse<T>> => {
    const slot = acquire();
    if (slot === null) return fail('busy');
    try {
      await slot;
      return await execute<T>(req);
    } catch {
      return fail('network');
    } finally {
      release();
    }
  };
}
