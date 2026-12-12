import type { ModuleContext } from '../../core/sdk';

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

let cleanup: (() => void) | undefined;

export function mount(el: HTMLElement, ctx: Pick<ModuleContext, 'providers'>): void {
  unmount();
  const doc = el.ownerDocument;
  // The M2 clock is display-only; there is no calendar action to focus or click.
  const chip = doc.createElement('span');
  chip.className = 'axi-chip clock';
  chip.style.cssText = 'gap: 8px; padding: 0 10px';

  const date = doc.createElement('span');
  date.className = 'date';
  date.style.color = 'var(--axi-text-dim)';

  const dot = doc.createElement('span');
  dot.className = 'dot';
  dot.setAttribute('aria-hidden', 'true');
  dot.style.cssText =
    'width: 3px; height: 3px; border-radius: 50%; background: var(--axi-accent); opacity: 0.8';

  const time = doc.createElement('span');
  time.className = 'time';
  time.style.cssText = 'font-weight: 600; letter-spacing: 0.01em';
  time.textContent = '—';

  chip.append(date, dot, time);
  const release = ctx.providers.get('date').subscribe((value) => {
    // The provider starts at null. Format its timestamp in local time, not its preformatted string.
    if (typeof value !== 'object' || value === null || !('now' in value)) return;
    if (typeof value.now !== 'number') return;
    const instant = new Date(value.now);
    if (Number.isNaN(instant.getTime())) return;
    date.textContent = dateFormat.format(instant);
    time.textContent = timeFormat.format(instant);
  });
  cleanup = () => {
    try {
      release();
    } finally {
      chip.remove();
    }
  };
  el.append(chip);
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
