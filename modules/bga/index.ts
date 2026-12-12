// The bar chip: opens / closes the stage, shows a small meter while it runs. Right-click: the panel.
import type { ModuleContext } from '../../core/sdk';
import { readSettings, readState, sameMonitor, type BgaState } from './host/shared';
import { drawMeter, ensureStyles } from './styles';

type ChipContext = Pick<
  ModuleContext,
  | 'icons'
  | 'settings'
  | 'openPanel'
  | 'openStage'
  | 'closeStage'
  | 'on'
  | 'schedule'
  | 'log'
  | 'monitor'
>;

/** The stage reports twice a second; past this it is gone. */
const STATE_TIMEOUT_MS = 1600;

let cleanup: (() => void) | undefined;

export function mount(el: HTMLElement, ctx: ChipContext): void {
  unmount();
  const doc = el.ownerDocument;
  ensureStyles(doc);
  const chip = doc.createElement('button');
  chip.type = 'button';
  chip.className = 'axi-chip bga';
  chip.append(ctx.icons.render('palette'));
  const meter = doc.createElement('canvas');
  meter.className = 'bga-meter';
  meter.setAttribute('aria-hidden', 'true');
  chip.append(meter);
  el.append(chip);

  let state: BgaState | null = null;
  let seenAt = 0;
  const render = (): void => {
    const on = state !== null;
    chip.classList.toggle('on', on);
    const label = on
      ? `BGA stage: ${state?.section ?? ''}${state && state.bpm > 0 ? `, ${String(state.bpm)} BPM` : ''}. Click to close, right-click for controls`
      : 'BGA stage: off. Click to open, right-click for controls';
    chip.title = label;
    chip.setAttribute('aria-label', label);
    chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on && state)
      drawMeter(meter, state.meter, doc.defaultView?.getComputedStyle(chip).color ?? '#8dbcff');
  };

  const onClick = (): void => {
    if (state) {
      ctx.closeStage();
      state = null;
      render();
    } else ctx.openStage();
  };
  const onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    ctx.openPanel();
  };
  chip.addEventListener('click', onClick);
  chip.addEventListener('contextmenu', onContextMenu);

  const offs = [
    ctx.on('state', (data) => {
      // Each monitor has its own stage: only the one on this window's monitor is ours.
      if (!sameMonitor(data, ctx.monitor)) return;
      state = readState(data);
      seenAt = Date.now();
      render();
    }),
    ctx.schedule(1000, () => {
      if (state && Date.now() - seenAt > STATE_TIMEOUT_MS) {
        state = null;
        render();
      }
    }),
  ];
  render();
  if (readSettings(ctx.settings.get()).autostart) ctx.openStage();

  cleanup = () => {
    for (const off of offs) off();
    chip.removeEventListener('click', onClick);
    chip.removeEventListener('contextmenu', onContextMenu);
    chip.remove();
  };
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
