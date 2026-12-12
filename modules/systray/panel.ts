import type { PanelContext } from '../../core/sdk/types';
import { maxIconsOf, readIcons } from './model';
import { ensureStyles } from './styles';
import { createTrayView } from './view/tray';

export type SystrayPanelContext = Pick<PanelContext, 'providers' | 'icons' | 'settings' | 'log'>;

/** Shows the icons the bar hides (from index `maxIcons` onward). `maxIcons` comes from `ctx.settings`. */
export function mountPanel(target: HTMLElement, ctx: SystrayPanelContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);

  let output: unknown;
  let settings = ctx.settings.get<unknown>();
  const view = createTrayView(doc, () => output, ctx.log);

  const grid = doc.createElement('div');
  grid.className = 'tray-grid';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Hidden tray icons');
  const empty = doc.createElement('div');
  empty.className = 'tray-empty';
  empty.textContent = 'No hidden icons';

  function render(): void {
    const hidden = readIcons(output).slice(maxIconsOf(settings));
    if (hidden.length === 0) {
      view.sync(grid, []);
      grid.remove();
      if (empty.parentNode !== target) target.replaceChildren(empty);
      return;
    }
    view.sync(grid, hidden);
    if (grid.parentNode !== target) target.replaceChildren(grid);
  }
  render();

  const releases: (() => void)[] = [];
  let released = false;
  const cleanup = (): void => {
    if (released) return;
    released = true;
    try {
      for (const release of releases) release();
    } finally {
      view.dispose();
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
    cleanup();
    throw error;
  }
  return cleanup;
}
