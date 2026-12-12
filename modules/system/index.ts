import type { ModuleContext } from '../../core/sdk';
import { field, percent, recordLive, type UsageSample } from './model';

type Context = Pick<ModuleContext, 'providers' | 'icons' | 'emit' | 'on'>;

function createChip(label: string, color: string, icon: SVGElement | HTMLElement) {
  const chip = document.createElement('span');
  chip.className = 'axi-chip';
  chip.title = label;
  chip.setAttribute('role', 'group');
  chip.setAttribute('aria-label', label);
  chip.style.color = color;

  const value = document.createElement('span');
  value.className = 'value';
  value.style.color = 'var(--axi-text)';
  value.style.minWidth = '3ch';
  value.style.textAlign = 'right';

  const meter = document.createElement('span');
  meter.className = 'axi-meter';
  meter.setAttribute('aria-hidden', 'true');
  const fill = meter.appendChild(document.createElement('span'));
  chip.append(icon, value, meter);

  const update = (level: number | null, muted = false) => {
    value.textContent = muted ? 'Muted' : level === null ? '—' : `${level}%`;
    meter.hidden = level === null && !muted;
    fill.style.width = `${muted ? 0 : (level ?? 0)}%`;
  };
  update(null);

  return {
    chip,
    update,
    setIcon(next: SVGElement | HTMLElement) {
      icon.replaceWith(next);
      icon = next;
    },
  };
}

const dispose: (() => void)[] = [];

export function mount(el: HTMLElement, ctx: Context): void {
  unmount();
  const { providers, icons } = ctx;
  // The sidebar window only exists while open, so the always-alive bar keeps the last 5 min and
  // hands a copy over on request. The bus also delivers an emitter's own events locally: the bar
  // listens only to `history-request` (never to its own `history` reply), and the section does
  // the opposite.
  const history: UsageSample[] = [];
  let cpuLevel: number | null = null;
  let ramLevel: number | null = null;
  dispose.push(() => {
    history.length = 0;
  });
  const cpu = createChip('CPU', 'var(--axi-peach)', icons.render('cpu'));
  const ram = createChip('RAM', 'var(--axi-mauve)', icons.render('memory'));
  const volume = createChip('Volume', 'var(--axi-sky)', icons.render('volume'));
  const chips = [cpu.chip, ram.chip, volume.chip];
  el.append(...chips);
  dispose.push(() => chips.forEach((chip) => chip.remove()));

  try {
    dispose.push(
      providers.get('cpu').subscribe((output) => {
        cpuLevel = percent(field(output, 'usage'));
        cpu.update(cpuLevel);
        recordLive(history, cpuLevel, ramLevel, Date.now());
      }),
    );
    dispose.push(
      providers.get('memory').subscribe((output) => {
        ramLevel = percent(field(output, 'usage'));
        ram.update(ramLevel);
        recordLive(history, cpuLevel, ramLevel, Date.now());
      }),
    );
    dispose.push(
      ctx.on('history-request', () => {
        ctx.emit('history', { samples: history.map(({ t, cpu, ram }) => ({ t, cpu, ram })) });
      }),
    );
    dispose.push(
      providers.get('audio').subscribe((output) => {
        const device = field(output, 'defaultPlaybackDevice');
        const level = percent(field(device, 'volume'));
        const muted = field(device, 'isMuted') === true;
        volume.update(level, muted);
        volume.setIcon(icons.render('volume', { level: (level ?? 0) / 100, off: muted }));
      }),
    );
  } catch (error) {
    unmount();
    throw error;
  }
}

export function unmount(): void {
  for (const cleanup of dispose.splice(0).reverse()) cleanup();
}
