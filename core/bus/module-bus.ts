/**
 * Per-module view of the bus: own topics are always prefixed with the module id, other modules'
 * topics can be listened to as `module-id:topic`, and the reserved `axi:` namespace is closed.
 */
import type { Bus } from './bus';

export interface ModuleBus {
  emit(topic: string, data: unknown): void;
  on(topic: string, cb: (data: unknown) => void): () => void;
  dispose(): void;
}

const TOPIC = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MODULE_ID = /^[a-z][a-z0-9-]{0,31}$/;
const RESERVED = 'axi';

const noop = (): void => undefined;

function invalid(topic: string, why: string): Error {
  return new Error(`invalid bus topic "${topic}": ${why}`);
}

export function createModuleBus(bus: Bus, moduleId: string): ModuleBus {
  const offs = new Set<() => void>();
  let disposed = false;

  const ownTopic = (topic: string): string => {
    if (moduleId === RESERVED) throw invalid(topic, `module id "${RESERVED}" is reserved`);
    if (!TOPIC.test(topic)) throw invalid(topic, `must match ${String(TOPIC)}`);
    return `${moduleId}:${topic}`;
  };

  const listenTopic = (topic: string): string => {
    const parts = topic.split(':');
    if (parts.length === 1) return ownTopic(topic);
    const [mod, name] = parts;
    if (parts.length !== 2 || mod === undefined || name === undefined) {
      throw invalid(topic, 'expected "topic" or "module-id:topic"');
    }
    if (mod === RESERVED) throw invalid(topic, `the "${RESERVED}:" namespace is reserved`);
    if (!MODULE_ID.test(mod)) throw invalid(topic, 'bad module id');
    if (!TOPIC.test(name)) throw invalid(topic, `must match ${String(TOPIC)}`);
    return topic;
  };

  return {
    emit(topic, data) {
      const full = ownTopic(topic);
      if (disposed) return;
      bus.emit(full, data);
    },

    on(topic, cb) {
      const full = listenTopic(topic);
      if (disposed) return noop;
      const off = bus.on(full, (data) => {
        cb(data);
      });
      const release = (): void => {
        if (offs.delete(release)) off();
      };
      offs.add(release);
      return release;
    },

    dispose() {
      disposed = true;
      for (const release of [...offs]) release();
    },
  };
}
