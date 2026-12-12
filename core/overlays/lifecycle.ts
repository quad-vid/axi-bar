// Closes a panel/popover window on Escape, outside click, or after being unfocused for a while.
import type { Timers } from '../runtime/timers';
import { realTimers } from '../runtime/timers';
import type { ZebarPort } from '../runtime/zebar';

export interface PanelLifecycleOptions {
  doc: Document;
  port: Pick<ZebarPort, 'closeSelf' | 'onFocusChanged'>;
  timers?: Timers;
  idleMs?: number;
  isInside?: (target: EventTarget | null) => boolean;
}

export async function attachPanelLifecycle(options: PanelLifecycleOptions): Promise<() => void> {
  const { doc, port, timers = realTimers, idleMs = 30_000 } = options;
  const isInside =
    options.isInside ??
    ((target: EventTarget | null): boolean => {
      const panel = doc.querySelector('[data-axi-panel]');
      return target instanceof Node && panel?.contains(target) === true;
    });

  let closed = false;
  let detached = false;
  let timer: unknown = null;

  const stopTimer = (): void => {
    if (timer === null) return;
    timers.clearTimeout(timer);
    timer = null;
  };
  const close = (): void => {
    if (closed || detached) return;
    closed = true;
    stopTimer();
    port.closeSelf().catch(() => undefined);
  };
  const startTimer = (): void => {
    stopTimer();
    timer = timers.setTimeout(() => {
      timer = null;
      close();
    }, idleMs);
  };

  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') close();
  };
  const onPointerdown = (event: Event): void => {
    if (!isInside(event.target)) close();
  };
  doc.addEventListener('keydown', onKeydown);
  doc.addEventListener('pointerdown', onPointerdown);
  startTimer();

  let unlisten: () => void = () => undefined;
  try {
    unlisten = await port.onFocusChanged((focused) => {
      if (closed || detached) return;
      if (focused) stopTimer();
      else startTimer();
    });
  } catch (error) {
    doc.removeEventListener('keydown', onKeydown);
    doc.removeEventListener('pointerdown', onPointerdown);
    stopTimer();
    throw error;
  }

  return () => {
    if (detached) return;
    detached = true;
    doc.removeEventListener('keydown', onKeydown);
    doc.removeEventListener('pointerdown', onPointerdown);
    stopTimer();
    unlisten();
  };
}
