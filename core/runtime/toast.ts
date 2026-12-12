// `ctx.toast` (PRD §5, §7.6): per-window rate limiter in front of `axi.ps1 toast`.
import { HELPER_PROGRAM, HELPER_TIMEOUT_MS, helperArgs } from '../secrets/helper';
import type { Shell } from './shell';
import { realTimers, type Timers } from './timers';

export const TOAST_TAG_INTERVAL_MS = 5 * 60_000;
export const TOAST_HOUR_MS = 60 * 60_000;
export const TOAST_MAX_PER_HOUR = 10;
export const TOAST_TITLE_MAX = 120;
export const TOAST_BODY_MAX = 400;

export interface ToastInput {
  title: string;
  body: string;
  tag?: string | undefined;
}

export interface Toaster {
  /** Never rejects: limits, bad input and helper failures are logged and dropped. */
  send(moduleId: string, toast: ToastInput): Promise<void>;
}

export const TOAST_STATE_PREFIX = 'axi-bar:toast:';

/** What the limiter needs from `localStorage`; Zebar widgets share one origin, so windows share it. */
export type ToastStorage = Pick<Storage, 'getItem' | 'setItem'>;

interface ToastState {
  lastByTag: Record<string, number>;
  sent: number[];
}

export interface ToasterDeps {
  /** Defaults to `window.localStorage` when reachable; otherwise state stays in memory. */
  storage?: ToastStorage | undefined;
  shell: Pick<Shell, 'exec'>;
  packDir: () => string;
  log: { info(message: string): void; warn(message: string): void };
  timers?: Pick<Timers, 'now'>;
}

const capChars = (text: string, max: number): string =>
  Array.from(text.trim()).slice(0, max).join('');

export function toBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** `${moduleId}.${tag}` reduced to `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`. */
export function toastTag(moduleId: string, tag: string | undefined): string {
  const raw = `${moduleId}.${tag ?? moduleId}`
    .replace(/[^A-Za-z0-9._:-]/gu, '-')
    .replace(/^[^A-Za-z0-9]+/u, '');
  return (raw === '' ? 'axi' : raw).slice(0, 64);
}

function defaultStorage(): ToastStorage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseState(text: string | null): ToastState | null {
  if (text === null) return null;
  try {
    const raw = JSON.parse(text) as unknown;
    if (typeof raw !== 'object' || raw === null) return null;
    const { lastByTag, sent } = raw as { lastByTag?: unknown; sent?: unknown };
    if (typeof lastByTag !== 'object' || lastByTag === null || !Array.isArray(sent)) return null;
    return {
      lastByTag: Object.fromEntries(
        Object.entries(lastByTag).filter((e): e is [string, number] => isTime(e[1])),
      ),
      sent: sent.filter(isTime),
    };
  } catch {
    return null;
  }
}

export function createToaster(deps: ToasterDeps): Toaster {
  const clock = deps.timers ?? realTimers;
  const storage = 'storage' in deps ? deps.storage : defaultStorage();
  // Fallback when storage is missing, throws or holds garbage.
  const memory: Record<string, ToastState> = {};

  const load = (moduleId: string): ToastState => {
    try {
      const parsed = parseState(storage?.getItem(TOAST_STATE_PREFIX + moduleId) ?? null);
      if (parsed) return parsed;
    } catch {
      // fall through to memory
    }
    return memory[moduleId] ?? { lastByTag: {}, sent: [] };
  };
  const save = (moduleId: string, state: ToastState): void => {
    memory[moduleId] = state;
    try {
      storage?.setItem(TOAST_STATE_PREFIX + moduleId, JSON.stringify(state));
    } catch {
      // memory copy stays
    }
  };
  const prune = (state: ToastState, now: number): ToastState => ({
    lastByTag: Object.fromEntries(
      Object.entries(state.lastByTag).filter(
        ([, t]) => t <= now && now - t < TOAST_TAG_INTERVAL_MS,
      ),
    ),
    sent: state.sent.filter((t) => t <= now && now - t < TOAST_HOUR_MS),
  });

  return {
    async send(moduleId, toast) {
      const prefix = `[${moduleId}] ctx.toast`;
      try {
        const input = toast as unknown as { title?: unknown; body?: unknown; tag?: unknown };
        if (
          typeof input.title !== 'string' ||
          typeof input.body !== 'string' ||
          (input.tag !== undefined && typeof input.tag !== 'string')
        ) {
          deps.log.warn(`${prefix} dropped: title, body and tag must be strings`);
          return;
        }
        const title = capChars(input.title, TOAST_TITLE_MAX);
        if (title === '') {
          deps.log.warn(`${prefix} dropped: empty title`);
          return;
        }
        const body = capChars(input.body, TOAST_BODY_MAX);
        const tag = toastTag(moduleId, input.tag);
        const now = clock.now();

        // Read-check-write right before sending, so other windows see it at once.
        const state = load(moduleId);
        const last = state.lastByTag[tag];
        // A backwards clock jump (now < last) is allowed and resets the tag.
        if (last !== undefined && last <= now && now - last < TOAST_TAG_INTERVAL_MS) {
          deps.log.info(`${prefix} dropped: tag "${tag}" already shown in the last 5 minutes`);
          return;
        }
        const pruned = prune(state, now);
        if (pruned.sent.length >= TOAST_MAX_PER_HOUR) {
          save(moduleId, pruned);
          deps.log.info(`${prefix} dropped: ${String(TOAST_MAX_PER_HOUR)} per hour reached`);
          return;
        }
        pruned.lastByTag[tag] = now;
        pruned.sent.push(now);
        save(moduleId, pruned);

        const rest = ['toast', '-Title64', toBase64Utf8(title)];
        if (body !== '') rest.push('-Body64', toBase64Utf8(body));
        rest.push('-Tag', tag);
        const out = await deps.shell.exec(HELPER_PROGRAM, helperArgs(deps.packDir(), ...rest), {
          timeoutMs: HELPER_TIMEOUT_MS,
        });
        if (out.code !== 0) deps.log.warn(`${prefix} helper failed (exit ${String(out.code)})`);
      } catch (error) {
        deps.log.warn(`${prefix} failed: ${error instanceof Error ? error.message : 'error'}`);
      }
    },
  };
}
