// Minimal Svelte-compatible store used by the runtime (no dependency on svelte/store).
import type { Readable } from '../sdk/types';

export interface Writable<T> extends Readable<T> {
  set(value: T): void;
  get(): T;
}

export function writable<T>(initial: T): Writable<T> {
  let current = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => current,
    set(value) {
      current = value;
      for (const run of [...listeners]) run(value);
    },
    subscribe(run) {
      listeners.add(run);
      run(current);
      return () => {
        listeners.delete(run);
      };
    },
  };
}
