// Popover: what the stage hears and shows, and live controls (open/close, next shot, flash, lock a scene).
import type { PanelContext } from '../../core/sdk/types';
import { collectionOf } from './content/collections';
import { readState, sameMonitor, type BgaCommand, type BgaState } from './host/shared';
import { drawMeter, ensureStyles } from './styles';

type BgaPanelContext = Pick<
  PanelContext,
  'openStage' | 'closeStage' | 'emit' | 'on' | 'schedule' | 'monitor'
>;

const STATE_TIMEOUT_MS = 1600;

function node<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function mountPanel(target: HTMLElement, ctx: BgaPanelContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);
  const root = node(doc, 'div', 'bga-panel');
  const head = node(doc, 'div', 'bga-head');
  const titles = node(doc, 'div');
  const title = node(doc, 'div', 'bga-title', 'BGA stage');
  const sub = node(doc, 'div', 'bga-sub', 'Off');
  titles.append(title, sub);
  const toggle = node(doc, 'button', 'bga-btn primary', 'Open');
  toggle.type = 'button';
  head.append(titles, toggle);

  const meter = node(doc, 'canvas', 'bga-meter-big');
  meter.setAttribute('aria-hidden', 'true');
  const stats = node(doc, 'div', 'bga-stats');
  const stat = (label: string): HTMLElement => {
    const box = node(doc, 'div', 'bga-stat');
    const value = node(doc, 'b', undefined, '—');
    box.append(value, node(doc, 'span', undefined, label));
    stats.append(box);
    return value;
  };
  const bpm = stat('BPM');
  const section = stat('Section');
  const scene = stat('Scene');

  const row = node(doc, 'div', 'bga-row');
  const command = (label: string, cmd: BgaCommand): HTMLButtonElement => {
    const b = node(doc, 'button', 'bga-btn', label);
    b.type = 'button';
    b.addEventListener('click', () => {
      ctx.emit('cmd', cmd);
    });
    row.append(b);
    return b;
  };
  command('Next shot', { action: 'next' });
  command('Flash', { action: 'flash' });
  const lock = node(doc, 'select', 'bga-select');
  lock.setAttribute('aria-label', 'Scene');
  // The lock list is the pool of the collection playing; it is rebuilt when the collection changes.
  let listed = '';
  const fillLock = (id: string): void => {
    if (id === listed) return;
    listed = id;
    const c = collectionOf(id);
    lock.replaceChildren(new Option(`Auto (${c.label}, follow the music)`, ''));
    for (const scene of c.scenes) lock.append(new Option(`Only ${scene}`, scene));
  };
  fillLock(collectionOf(undefined).id);
  lock.addEventListener('change', () => {
    ctx.emit('cmd', { action: 'lock', scene: lock.value || null } satisfies BgaCommand);
  });
  row.append(lock);
  const note = node(
    doc,
    'div',
    'bga-note',
    'Plays behind your windows. Switch to an empty workspace to watch it full screen. White flashes can be softened in Settings.',
  );
  root.append(head, meter, stats, row, note);
  target.append(root);

  let state: BgaState | null = null;
  let seenAt = 0;
  const render = (): void => {
    const on = state !== null;
    toggle.textContent = on ? 'Close' : 'Open';
    sub.textContent = on
      ? state?.hidden
        ? 'Running, hidden by a fullscreen window'
        : `Running · ${state?.track ?? ''}`
      : 'Off';
    bpm.textContent = state && state.bpm > 0 ? String(state.bpm) : '—';
    section.textContent = state?.section ?? '—';
    scene.textContent = state?.scene ?? '—';
    if (state) fillLock(state.collection);
    drawMeter(meter, state?.meter ?? [], '#8dbcff');
  };
  const onToggle = (): void => {
    if (state) {
      ctx.closeStage();
      state = null;
      render();
    } else ctx.openStage();
  };
  toggle.addEventListener('click', onToggle);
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
  return () => {
    for (const off of offs) off();
    toggle.removeEventListener('click', onToggle);
    root.remove();
  };
}
