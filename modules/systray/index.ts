import type { ModuleContext } from '../../core/sdk';
import { maxIconsOf, readIcons } from './model';
import { ensureStyles } from './styles';
import { createTrayView } from './view/tray';

type SystrayModuleContext = Pick<
  ModuleContext,
  'providers' | 'icons' | 'settings' | 'openPanel' | 'log' | 'schedule'
>;

let cleanup: (() => void) | undefined;

/**
 * Zebar 3.3.1 cannot restart its systray provider inside one process: after the bar page reloads
 * (Ajustes does that when modules are enabled or disabled) the new provider never emits until
 * Zebar restarts. If nothing arrives within this window, the chip says so instead of vanishing.
 */
export const STALL_MS = 8000;
const STALL_TEXT = 'Restart Zebar to show tray icons';

export function mount(el: HTMLElement, ctx: SystrayModuleContext): void {
  unmount();
  const doc = el.ownerDocument;
  ensureStyles(doc);

  const chip = doc.createElement('span');
  chip.className = 'axi-chip systray';
  chip.setAttribute('aria-label', 'System tray');

  let output: unknown;
  let settings = ctx.settings.get<unknown>();
  const view = createTrayView(doc, () => output, ctx.log);

  // The panel is a separate window, so the open state is unknown here: always "false".
  const more = doc.createElement('button');
  more.type = 'button';
  more.className = 'tray-more';
  more.setAttribute('aria-label', 'Show hidden icons');
  more.setAttribute('aria-haspopup', 'dialog');
  more.setAttribute('aria-expanded', 'false');
  more.append(ctx.icons.render('chevron_up'));
  const onMore = (): void => ctx.openPanel();
  more.addEventListener('click', onMore);

  const stalled = doc.createElement('span');
  stalled.className = 'axi-chip systray-stalled';
  stalled.setAttribute('role', 'status');
  stalled.title = STALL_TEXT;
  stalled.append(ctx.icons.render('warning_alert'), doc.createTextNode(' Restart Zebar'));
  let emitted = false;
  // ctx.schedule is the only timer a module may use; its first run is (almost) immediate, so the
  // hint shows once STALL_MS have passed since mount, then the job stops.
  const mountedAt = Date.now();
  let stopStallCheck: (() => void) | undefined;
  const endStallCheck = (): void => {
    stopStallCheck?.();
    stopStallCheck = undefined;
  };
  stopStallCheck = ctx.schedule(1000, () => {
    if (emitted) return endStallCheck();
    if (Date.now() - mountedAt < STALL_MS) return;
    el.append(stalled);
    endStallCheck();
  });

  function render(): void {
    if (output !== null && output !== undefined && !emitted) {
      emitted = true;
      endStallCheck();
      stalled.remove();
    }
    const icons = readIcons(output);
    if (icons.length === 0) {
      chip.remove();
      view.sync(chip, []);
      more.remove();
      return;
    }
    const max = maxIconsOf(settings);
    const overflow = icons.length > max;
    view.sync(chip, icons.slice(0, max), overflow ? more : undefined);
    if (!overflow) more.remove();
    if (chip.parentNode !== el) el.append(chip);
  }

  const releases: (() => void)[] = [];
  cleanup = () => {
    try {
      for (const release of releases) release();
    } finally {
      endStallCheck();
      stalled.remove();
      view.dispose();
      more.removeEventListener('click', onMore);
      chip.remove();
      output = undefined;
    }
  };
  try {
    releases.push(
      ctx.providers.get('systray').subscribe((value) => {
        output = value;
        render();
      }),
    );
    releases.push(
      ctx.settings.onChange((value) => {
        settings = value;
        render();
      }),
    );
  } catch (error) {
    unmount();
    throw error;
  }
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
