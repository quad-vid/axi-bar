// Per-window secret store. Values live in this closure only: never in localStorage, settings,
// logs, the bus or error messages. Reads go through `axi.ps1 secret get <name>`.
import type { Shell } from '../runtime/shell';
import { HELPER_PROGRAM, HELPER_TIMEOUT_MS, helperArgs } from './helper';

export type SecretRead =
  { ok: true; value: string } | { ok: false; error: 'secret_missing' | 'secret_unavailable' };

export type SecretStatus = 'present' | 'absent' | 'unavailable';

export interface SecretStore {
  /** Cached after the first successful read; concurrent callers share one in-flight read. */
  get(name: string): Promise<SecretRead>;
  /** Forgets the cached value (and any in-flight read) so the next `get` re-reads it (401 flow). */
  invalidate(name: string): void;
  /** Asks the helper without caching or returning the value (for settings). */
  status(name: string): Promise<SecretStatus>;
}

export interface SecretStoreDeps {
  shell: Pick<Shell, 'exec'>;
  /** Absolute pack directory, same form as `ZebarPort.packDir()`. */
  packDir: () => string;
  log: { warn(message: string): void };
}

const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const EXIT_ABSENT = 3;

export function createSecretStore(deps: SecretStoreDeps): SecretStore {
  const cache = new Map<string, string>();
  const inflight = new Map<string, Promise<SecretRead>>();
  const generation = new Map<string, number>();

  const run = (...rest: string[]) =>
    deps.shell.exec(HELPER_PROGRAM, helperArgs(deps.packDir(), ...rest), {
      timeoutMs: HELPER_TIMEOUT_MS,
    });
  // Only the secret name and exit code are logged, never output.
  const describe = (error: unknown): string => (error instanceof Error ? error.message : 'error');

  const read = async (name: string): Promise<SecretRead> => {
    try {
      const out = await run('secret', 'get', name);
      if (out.code === 0 && out.stdout !== '') return { ok: true, value: out.stdout };
      if (out.code === EXIT_ABSENT || out.code === 0) return { ok: false, error: 'secret_missing' };
      deps.log.warn(`secret "${name}" read failed (exit ${String(out.code)})`);
    } catch (error) {
      deps.log.warn(`secret "${name}" read failed: ${describe(error)}`);
    }
    return { ok: false, error: 'secret_unavailable' };
  };

  return {
    get(name) {
      if (!NAME_PATTERN.test(name)) return Promise.resolve({ ok: false, error: 'secret_missing' });
      const cached = cache.get(name);
      if (cached !== undefined) return Promise.resolve({ ok: true, value: cached });
      const shared = inflight.get(name);
      if (shared) return shared;
      const startedAt = generation.get(name) ?? 0;
      const promise: Promise<SecretRead> = read(name)
        .then((result) => {
          if (result.ok && (generation.get(name) ?? 0) === startedAt) cache.set(name, result.value);
          return result;
        })
        .finally(() => {
          if (inflight.get(name) === promise) inflight.delete(name);
        });
      inflight.set(name, promise);
      return promise;
    },

    invalidate(name) {
      cache.delete(name);
      inflight.delete(name);
      generation.set(name, (generation.get(name) ?? 0) + 1);
    },

    async status(name) {
      if (!NAME_PATTERN.test(name)) return 'absent';
      try {
        const out = await run('secret', 'status', name);
        const text = out.stdout.trim();
        if (out.code === 0 && text === 'present') return 'present';
        if (out.code === 0 && text === 'absent') return 'absent';
        deps.log.warn(`secret "${name}" status failed (exit ${String(out.code)})`);
      } catch (error) {
        deps.log.warn(`secret "${name}" status failed: ${describe(error)}`);
      }
      return 'unavailable';
    },
  };
}
