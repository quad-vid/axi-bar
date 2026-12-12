// Shared Zebar providers: one per type per window, ref-counted, with retry/backoff (PRD §4.2, S10).
import type { ProviderName, Readable } from '../sdk/types';
import { writable, type Writable } from './store';
import { realTimers, type Timers } from './timers';
import { createSpectrumHandle } from './spectrum';
import type { ProviderHandle, ZebarPort } from './zebar';

/** 1 s, 5 s, 30 s, then every 2 min (same ladder as stream modules, PRD §6.2). */
export const RETRY_DELAYS_MS = [1000, 5000, 30_000, 120_000] as const;

export interface Providers {
  /** Latest output; keeps the last good value while the provider is erroring. `null` before the first one. */
  get(name: ProviderName): Readable<unknown>;
  /** Latest error message (zebar `errorMap` semantics; `hasErrors` lies in 3.3.1, S10). `null` = no error. */
  error(name: ProviderName): Readable<string | null>;
  /** Focus one workspace using an already active GlazeWM provider. */
  runWorkspaceFocus(command: string): Promise<void>;
  stopAll(): void;
}

// Allowlist of GlazeWM commands a module may send: focus a workspace, toggle pause, or leave a
// binding mode. Names are a bare word or a simple single-quoted phrase. No escapes, option-like
// words, alternate whitespace, or trailing input. The IPC client forwards the command verbatim.
const NAME =
  "(?:[A-Za-z0-9_.][A-Za-z0-9_.-]*|'[A-Za-z0-9_.][A-Za-z0-9_.-]*(?: [A-Za-z0-9_.][A-Za-z0-9_.-]*)*')";
const allowedCommand = new RegExp(
  `^(?:focus --workspace ${NAME}|wm-disable-binding-mode --name ${NAME}|wm-toggle-pause)(?![\\s\\S])`,
);

export function assertWorkspaceFocusCommand(command: unknown): asserts command is string {
  if (typeof command !== 'string' || !allowedCommand.test(command)) {
    throw new Error(
      'Only a single GlazeWM workspace focus, pause toggle or binding-mode exit command is allowed',
    );
  }
}

interface Entry {
  value: Writable<unknown>;
  error: Writable<string | null>;
  handle: ProviderHandle | null;
  refs: number;
  attempt: number;
  timer: unknown;
  dead: boolean;
}

function bytesOf(measure: unknown): number | undefined {
  if (typeof measure !== 'object' || measure === null) return undefined;
  const bytes = (measure as Record<string, unknown>).bytes;
  return typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0 ? bytes : undefined;
}

/** Only the per-second byte rates, as fresh objects; anything malformed becomes `null`. */
function projectTraffic(traffic: unknown): unknown {
  if (typeof traffic !== 'object' || traffic === null) return null;
  const t = traffic as Record<string, unknown>;
  const received = bytesOf(t.received);
  const transmitted = bytesOf(t.transmitted);
  return received === undefined || transmitted === undefined
    ? null
    : { received: { bytes: received }, transmitted: { bytes: transmitted } };
}

function project(name: ProviderName, output: unknown): unknown {
  if (typeof output !== 'object' || output === null) return output;
  if (name === 'glazewm') {
    // Expose snapshot data, not the provider's unrestricted command capability.
    const snapshot: Record<string, unknown> = { ...output };
    delete snapshot.runCommand;
    return snapshot;
  }
  if (name !== 'network') return output;
  // S10: `interfaces[]` lies (Wi-Fi Direct looks like wifi); expose only the default route,
  // plus a narrowed `traffic` (aggregate bytes per second, not tied to any interface).
  const o = output as Record<string, unknown>;
  return {
    defaultInterface: o.defaultInterface ?? null,
    defaultGateway: o.defaultGateway ?? null,
    traffic: projectTraffic(o.traffic),
  };
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function createProviders(port: ZebarPort, timers: Timers = realTimers): Providers {
  const entries = new Map<ProviderName, Entry>();

  const scheduleRetry = (name: ProviderName, entry: Entry): void => {
    if (entry.dead || entry.timer !== null) return;
    const delay = RETRY_DELAYS_MS[Math.min(entry.attempt, RETRY_DELAYS_MS.length - 1)] ?? 120_000;
    entry.attempt += 1;
    entry.timer = timers.setTimeout(() => {
      entry.timer = null;
      if (entry.dead) return;
      if (entry.handle) {
        entry.handle.restart().catch(() => {
          scheduleRetry(name, entry);
        });
      } else {
        connect(name, entry);
      }
    }, delay);
  };

  const connect = (name: ProviderName, entry: Entry): void => {
    let handle: ProviderHandle;
    try {
      // `spectrum` is not a Zebar provider: the native audio helper behind the same handle.
      handle =
        name === 'spectrum'
          ? createSpectrumHandle({ port, timers })
          : port.createProvider({ type: name });
    } catch (error) {
      entry.error.set(message(error));
      scheduleRetry(name, entry);
      return;
    }
    entry.handle = handle;
    handle.onOutput((output) => {
      if (entry.dead) return;
      entry.attempt = 0;
      if (entry.timer !== null) {
        timers.clearTimeout(entry.timer);
        entry.timer = null;
      }
      entry.error.set(null);
      entry.value.set(project(name, output));
    });
    handle.onError((error) => {
      if (entry.dead) return;
      entry.error.set(error);
      scheduleRetry(name, entry);
    });
    entry.error.set(null);
  };

  const acquire = (name: ProviderName): (() => void) => {
    let entry = entries.get(name);
    if (!entry) {
      entry = {
        value: writable<unknown>(null),
        error: writable<string | null>(null),
        handle: null,
        refs: 0,
        attempt: 0,
        timer: null,
        dead: false,
      };
      entries.set(name, entry);
      connect(name, entry);
    }
    entry.refs += 1;
    const held = entry;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      held.refs -= 1;
      if (held.refs === 0) destroy(name, held);
    };
  };

  const destroy = (name: ProviderName, entry: Entry): void => {
    entry.dead = true;
    if (entry.timer !== null) timers.clearTimeout(entry.timer);
    entry.timer = null;
    if (entries.get(name) === entry) entries.delete(name);
    entry.handle?.stop().catch(() => undefined);
  };

  const view = <T>(name: ProviderName, pick: (e: Entry) => Writable<T>): Readable<T> => ({
    subscribe(run) {
      const release = acquire(name);
      const entry = entries.get(name);
      const off = entry ? pick(entry).subscribe(run) : () => undefined;
      return () => {
        off();
        release();
      };
    },
  });

  return {
    get: (name) => view(name, (e) => e.value),
    error: (name) => view(name, (e) => e.error),
    async runWorkspaceFocus(command) {
      assertWorkspaceFocusCommand(command);
      const output = entries.get('glazewm')?.handle?.output;
      if (
        typeof output !== 'object' ||
        output === null ||
        !('runCommand' in output) ||
        typeof output.runCommand !== 'function'
      ) {
        throw new Error('GlazeWM provider output with runCommand is not available');
      }
      const provider = output as { runCommand(command: string): unknown };
      await Promise.resolve(provider.runCommand(command));
    },
    stopAll() {
      for (const [name, entry] of [...entries]) destroy(name, entry);
    },
  };
}
