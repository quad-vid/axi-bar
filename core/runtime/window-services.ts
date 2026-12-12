// Per-window network/secret/toast services: one secret store and one toast limiter per window.
import { HELPER_PROGRAM, HELPER_TIMEOUT_MS, helperArgs } from '../secrets/helper';
import { createSecretStore, type SecretStore } from '../secrets/store';
import type { FetchLike, NativeHelper } from './http';
import type { Shell } from './shell';
import { createToaster, type Toaster } from './toast';
import type { ZebarPort } from './zebar';

export interface WindowServices {
  readonly secrets: SecretStore;
  readonly toaster: Toaster;
  readonly fetch: FetchLike;
  /** `axi.ps1 http …` for `permissions.httpNative` origins. */
  readonly helperHttp: NativeHelper;
}

export interface WindowServicesOptions {
  port: Pick<ZebarPort, 'packDir'>;
  shell: Pick<Shell, 'exec'>;
  log: { info(message: string): void; warn(message: string): void };
}

export function createWindowServices(options: WindowServicesOptions): WindowServices {
  const { port, shell, log } = options;
  const packDir = (): string => port.packDir();
  return {
    secrets: createSecretStore({ shell, packDir, log }),
    toaster: createToaster({ shell, packDir, log }),
    // Looked up per call so tests can stub the global.
    fetch: (input, init) => globalThis.fetch(input, init),
    helperHttp: (args) =>
      shell.exec(HELPER_PROGRAM, helperArgs(packDir(), 'http', ...args), {
        timeoutMs: HELPER_TIMEOUT_MS,
      }),
  };
}
