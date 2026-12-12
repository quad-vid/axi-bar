import { createBus } from '../bus/bus';
import { bootSidebarToggle } from '../overlays/toggle';
import type { ZebarPort } from '../runtime/zebar';
import { createZebarFake } from '../runtime/zebar.fake';

const log = {
  warn: (m: string) => {
    console.warn(`[axi] ${m}`);
  },
  error: (m: string) => {
    console.error(`[axi] ${m}`);
  },
};

async function createPort(): Promise<ZebarPort> {
  if (!('__TAURI_INTERNALS__' in window)) return createZebarFake();
  const { createRealZebarPort } = await import('../runtime/zebar');
  return createRealZebarPort();
}

createPort()
  .then((port) => {
    const bus = createBus({ from: `toggle-${Math.random().toString(36).slice(2, 10)}`, log });
    const dispose = bootSidebarToggle({ bus, port, log });
    window.addEventListener('pagehide', () => {
      dispose();
      bus.close();
    });
  })
  .catch((error: unknown) => {
    log.error(`toggle failed: ${error instanceof Error ? error.message : String(error)}`);
  });
