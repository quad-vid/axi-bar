import type { ModuleContext } from '../../core/sdk/types';

type Context = Pick<ModuleContext, 'providers' | 'icons'>;

// The SDK exposes unknown provider snapshots. Read only the window fields used by this chip.
function readWindow(output: unknown): { processName: string; title: string } | null {
  if (!output || typeof output !== 'object' || !('focusedContainer' in output)) return null;
  const focus = output.focusedContainer;
  if (
    !focus ||
    typeof focus !== 'object' ||
    !('type' in focus) ||
    focus.type !== 'window' ||
    !('processName' in focus) ||
    typeof focus.processName !== 'string' ||
    !('title' in focus) ||
    typeof focus.title !== 'string'
  ) {
    return null;
  }
  return { processName: focus.processName, title: focus.title };
}

let cleanup: (() => void) | undefined;

export function mount(el: HTMLElement, ctx: Context): void {
  unmount();
  const doc = el.ownerDocument;
  const separator = doc.createElement('span');
  separator.className = 'axi-sep';
  separator.setAttribute('aria-hidden', 'true');

  const chip = doc.createElement('span');
  chip.className = 'axi-chip window-title';
  chip.style.maxWidth = '220px';
  chip.style.color = 'var(--axi-text-dim)';

  const icon = ctx.icons.render('terminal');
  icon.style.color = 'var(--axi-accent)';
  const process = doc.createElement('span');
  process.className = 'process';
  process.style.color = 'var(--axi-text)';
  process.style.fontWeight = '600';
  const title = doc.createElement('span');
  title.style.overflow = 'hidden';
  title.style.textOverflow = 'ellipsis';
  chip.append(icon, process, title);

  const remove = (): void => {
    separator.remove();
    chip.remove();
  };
  const unsubscribe = ctx.providers.get('glazewm').subscribe((output) => {
    const window = readWindow(output);
    if (!window) {
      remove();
      return;
    }
    process.textContent = window.processName;
    const prefix = window.processName && window.title ? '· ' : '';
    title.textContent = `${prefix}${window.title}`;
    chip.title = [window.processName, window.title].filter(Boolean).join(' · ');
    if (chip.parentNode !== el) el.append(separator, chip);
  });

  cleanup = () => {
    try {
      unsubscribe();
    } finally {
      remove();
    }
  };
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
