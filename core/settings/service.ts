/**
 * Settings service (PRD §7.1): `user/settings.json` is the store, `localStorage` a startup mirror.
 * Writes are serialized (one queue, each under a Web Lock) and announced on the bus so other
 * windows re-read the file. Uses the raw core bus: the `axi:` namespace is reserved for the core.
 */
import type { Bus } from '../bus/bus';
import type { SettingsStore } from '../slots/context';
import {
  moduleValues,
  normalizeDocument,
  type CoreSettings,
  type SettingsDocument,
  type SettingsManifest,
} from './document';

export const SETTINGS_CHANGED_TOPIC = 'axi:settings:changed';
export const SETTINGS_MIRROR_KEY = 'axi-bar:settings';
export const SETTINGS_LOCK_NAME = 'axi-bar-settings';

export interface SettingsServiceLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface SettingsServiceDeps {
  manifests: SettingsManifest[];
  /** Resolves `null` when the settings file does not exist. */
  readFile: () => Promise<unknown>;
  /** The writer port is responsible for temp file + rename + backups. */
  writeFile: (doc: SettingsDocument) => Promise<void>;
  mirror: Pick<Storage, 'getItem' | 'setItem'>;
  bus: Bus;
  /** Web Locks; defaults to running `fn` directly. */
  lock?: (name: string, fn: () => Promise<void>) => Promise<void>;
  log: SettingsServiceLog;
}

export interface SettingsService {
  load(): Promise<void>;
  core(): CoreSettings;
  module(id: string): SettingsStore;
  updateCore(mutate: (core: CoreSettings) => void): Promise<void>;
  onCoreChange(cb: (core: CoreSettings) => void): () => void;
  dispose(): void;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const noop = (): void => undefined;

export function createSettingsService(deps: SettingsServiceDeps): SettingsService {
  const { manifests, bus, log } = deps;
  const lock = deps.lock ?? ((_name: string, fn: () => Promise<void>) => fn());

  const readMirror = (): unknown => {
    try {
      const text = deps.mirror.getItem(SETTINGS_MIRROR_KEY);
      return text === null ? null : (JSON.parse(text) as unknown);
    } catch {
      return null;
    }
  };
  const writeMirror = (doc: SettingsDocument): void => {
    try {
      deps.mirror.setItem(SETTINGS_MIRROR_KEY, JSON.stringify(doc));
    } catch (error) {
      log.warn(`settings: could not update the mirror: ${errorMessage(error)}`);
    }
  };

  let doc: SettingsDocument = normalizeDocument(readMirror(), manifests).doc;
  let persisted: SettingsDocument = doc;
  let rev = 0;
  let selfEmit = false;
  let disposed = false;
  let tail: Promise<unknown> = Promise.resolve();

  const coreListeners = new Set<(core: CoreSettings) => void>();
  const moduleListeners = new Map<string, Set<(value: unknown) => void>>();

  const safely = (fn: () => void): void => {
    try {
      fn();
    } catch (error) {
      log.error(`settings: listener threw: ${errorMessage(error)}`);
    }
  };

  /** Makes `next` the in-memory document and notifies listeners whose values changed. */
  const applyDoc = (next: SettingsDocument): void => {
    const prev = doc;
    doc = next;
    if (JSON.stringify(prev.core) !== JSON.stringify(next.core)) {
      for (const cb of [...coreListeners]) safely(() => cb(structuredClone(next.core)));
    }
    for (const [id, listeners] of moduleListeners) {
      const before = JSON.stringify(moduleValues(prev, id));
      const after = JSON.stringify(moduleValues(next, id));
      if (before === after) continue;
      for (const cb of [...listeners]) safely(() => cb(moduleValues(next, id)));
    }
  };

  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn);
    tail = run.then(noop, noop);
    return run;
  };

  /** Must run inside the queue. */
  const doWrite = async (snapshot: SettingsDocument): Promise<void> => {
    try {
      await lock(SETTINGS_LOCK_NAME, () => deps.writeFile(snapshot));
    } catch (error) {
      log.error(`settings: write failed: ${errorMessage(error)}`);
      throw error;
    }
    persisted = snapshot;
    writeMirror(snapshot);
    rev += 1;
    selfEmit = true;
    try {
      bus.emit(SETTINGS_CHANGED_TOPIC, { rev });
    } finally {
      selfEmit = false;
    }
  };

  const commit = async (candidate: SettingsDocument): Promise<void> => {
    applyDoc(candidate);
    try {
      await enqueue(() => doWrite(candidate));
    } catch (error) {
      applyDoc(persisted);
      throw error;
    }
  };

  const load = (): Promise<void> =>
    enqueue(async () => {
      let raw: unknown;
      try {
        raw = await deps.readFile();
      } catch (error) {
        log.error(`settings: could not read the settings file: ${errorMessage(error)}`);
        return;
      }
      const result = normalizeDocument(raw, manifests);
      applyDoc(result.doc);
      if (raw !== null && result.migrated.length === 0 && !result.repaired) {
        persisted = result.doc;
        writeMirror(result.doc);
        return;
      }
      if (result.migrated.length > 0) {
        log.info(`settings: migrated modules: ${result.migrated.join(', ')}`);
      } else if (raw !== null) {
        log.warn('settings: repaired invalid values in the settings file');
      }
      try {
        await doWrite(result.doc);
      } catch {
        // already logged by doWrite; startup continues with the in-memory document
      }
    });

  const refreshFromFile = (): Promise<void> =>
    enqueue(async () => {
      if (disposed) return;
      try {
        const raw = await deps.readFile();
        if (raw === null || disposed) return;
        const { doc: next } = normalizeDocument(raw, manifests);
        persisted = next;
        applyDoc(next);
        writeMirror(next);
      } catch (error) {
        log.warn(`settings: could not re-read after a remote change: ${errorMessage(error)}`);
      }
    });

  const offBus = bus.on(SETTINGS_CHANGED_TOPIC, () => {
    if (selfEmit || disposed) return;
    void refreshFromFile();
  });

  return {
    load,

    core: () => structuredClone(doc.core),

    module(id) {
      return {
        get: <T = unknown>(): T => moduleValues(doc, id) as T,
        set(next) {
          const raw: SettingsDocument = {
            ...doc,
            modules: { ...doc.modules, [id]: { ...next } },
          };
          const candidate = normalizeDocument(raw, manifests).doc;
          commit(candidate).catch(noop); // failure already logged and rolled back
        },
        onChange(cb) {
          let set = moduleListeners.get(id);
          if (!set) {
            set = new Set();
            moduleListeners.set(id, set);
          }
          set.add(cb);
          return () => {
            moduleListeners.get(id)?.delete(cb);
          };
        },
      };
    },

    async updateCore(mutate) {
      const core = structuredClone(doc.core);
      mutate(core);
      const candidate = normalizeDocument({ ...doc, core }, manifests).doc;
      await commit(candidate);
    },

    onCoreChange(cb) {
      coreListeners.add(cb);
      return () => {
        coreListeners.delete(cb);
      };
    },

    dispose() {
      disposed = true;
      offBus();
      coreListeners.clear();
      moduleListeners.clear();
    },
  };
}
