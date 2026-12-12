// Window-side wiring of the settings service: real file I/O over the Zebar port, then `load()`.
import type { Bus } from '../bus/bus';
import type { ZebarPort } from '../runtime/zebar';
import type { SettingsManifest } from './document';
import { createSettingsFileIO } from './file-io';
import { createSettingsService, type SettingsService, type SettingsServiceLog } from './service';

export interface BootSettingsDeps {
  port: Pick<ZebarPort, 'packDir' | 'shellExec'>;
  bus: Bus;
  manifests: SettingsManifest[];
  /** Defaults to `window.fetch` with `cache: 'no-store'`. */
  fetchText?: (url: string) => Promise<{ status: number; text: string }>;
  /** Defaults to `window.localStorage`. */
  mirror?: Pick<Storage, 'getItem' | 'setItem'>;
  /** Defaults to `navigator.locks.request` when available, else no lock. */
  lock?: (name: string, fn: () => Promise<void>) => Promise<void>;
  log: SettingsServiceLog;
  /** False outside Zebar: keep settings in memory and the mirror, never touch `user/`. */
  persist?: boolean;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function defaultFetchText(url: string): Promise<{ status: number; text: string }> {
  const response = await fetch(url, { cache: 'no-store' });
  return { status: response.status, text: await response.text() };
}

function defaultLock(): BootSettingsDeps['lock'] {
  if (typeof navigator === 'undefined' || !('locks' in navigator)) return undefined;
  const { locks } = navigator;
  return (name, fn) => locks.request(name, fn);
}

const memoryIO = {
  // Like a missing file: start from defaults without a repair warning.
  readFile: (): Promise<unknown> => Promise.resolve(null),
  writeFile: (): Promise<void> => Promise.resolve(),
};

/** Builds the settings service and loads it. Load errors are logged: the window still boots. */
export async function bootSettings(deps: BootSettingsDeps): Promise<SettingsService> {
  const { port, log } = deps;
  let packDir: string | undefined;
  if (deps.persist !== false) {
    try {
      packDir = port.packDir();
    } catch (error) {
      log.warn(`settings: pack folder unknown, not persisting: ${errorMessage(error)}`);
    }
  }
  const io =
    packDir === undefined
      ? memoryIO
      : createSettingsFileIO({
          exec: async (program, args) => {
            const out = await port.shellExec(program, args);
            // A missing exit code (killed by a signal) is a failure.
            return { code: out.exitCode ?? -1, stderr: out.stderr };
          },
          packDir,
          fetchText: deps.fetchText ?? defaultFetchText,
          log,
        });
  const lock = deps.lock ?? defaultLock();
  const service = createSettingsService({
    manifests: deps.manifests,
    readFile: io.readFile,
    writeFile: io.writeFile,
    mirror: deps.mirror ?? window.localStorage,
    bus: deps.bus,
    ...(lock ? { lock } : {}),
    log,
  });
  try {
    await service.load();
  } catch (error) {
    log.error(`settings: load failed: ${errorMessage(error)}`);
  }
  return service;
}
