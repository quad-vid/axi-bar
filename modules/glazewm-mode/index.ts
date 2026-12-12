import type { ModuleContext } from '../../core/sdk/types';

type Context = Pick<ModuleContext, 'providers' | 'icons' | 'glazewm'>;

type Mode = { kind: 'paused' } | { kind: 'binding'; name: string; label: string };

// The SDK exposes unknown provider snapshots. Read only `isPaused` and `bindingModes`.
function readMode(output: unknown): Mode | null {
  if (!output || typeof output !== 'object') return null;
  if ('isPaused' in output && output.isPaused === true) return { kind: 'paused' };
  if (!('bindingModes' in output) || !Array.isArray(output.bindingModes)) return null;
  const modes: unknown[] = output.bindingModes;
  for (const mode of modes) {
    if (!mode || typeof mode !== 'object' || !('name' in mode) || typeof mode.name !== 'string') {
      continue;
    }
    const display =
      'displayName' in mode && typeof mode.displayName === 'string' && mode.displayName.trim()
        ? mode.displayName
        : mode.name;
    return { kind: 'binding', name: mode.name, label: display.toUpperCase() };
  }
  return null;
}

const quote = (name: string): string =>
  /^[\w.][\w.-]*$/.test(name) ? name : `'${name.replaceAll("'", "'\\''")}'`;

let cleanup: (() => void) | undefined;

export function mount(el: HTMLElement, ctx: Context): void {
  unmount();
  const doc = el.ownerDocument;
  const chip = doc.createElement('button');
  chip.type = 'button';
  chip.className = 'axi-chip glazewm-mode';
  chip.style.fontWeight = '600';
  const label = doc.createElement('span');

  let command = '';
  chip.addEventListener('click', () => {
    // GlazeWM may already have left the mode; nothing to report.
    if (command) void ctx.glazewm(command).catch(() => undefined);
  });

  const unsubscribe = ctx.providers.get('glazewm').subscribe((output) => {
    const mode = readMode(output);
    if (!mode) {
      command = '';
      chip.remove();
      return;
    }
    const paused = mode.kind === 'paused';
    command = paused ? 'wm-toggle-pause' : `wm-disable-binding-mode --name ${quote(mode.name)}`;
    label.textContent = paused ? 'PAUSED' : mode.label;
    chip.classList.toggle('axi-state-critical', paused);
    chip.style.color = paused ? '' : 'var(--axi-accent)';
    const text = paused
      ? 'GlazeWM paused. Click to resume'
      : `GlazeWM mode ${mode.name}. Click to leave`;
    chip.setAttribute('aria-label', text);
    chip.title = text;
    chip.replaceChildren(ctx.icons.render(paused ? 'media_pause' : 'key'), label);
    if (chip.parentNode !== el) el.append(chip);
  });

  cleanup = () => {
    try {
      unsubscribe();
    } finally {
      chip.remove();
    }
  };
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
