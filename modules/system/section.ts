import type { SectionContext } from '../../core/sdk/types';
import {
  field,
  percent,
  pruneSamples,
  readHistoryPayload,
  recordLive,
  sparkPath,
  SPARK_HEIGHT,
  SPARK_WIDTH,
  type UsageSample,
} from './model';
import { ensureStyles } from './styles';

export type SystemSectionContext = Pick<SectionContext, 'providers' | 'emit' | 'on'>;

const SVG_NS = 'http://www.w3.org/2000/svg';

function column(doc: Document, key: 'cpu' | 'ram', label: string) {
  const col = doc.createElement('div');
  col.className = `sys-col sys-${key}`;
  const name = doc.createElement('div');
  name.className = 'sys-dim';
  name.textContent = label;
  const stat = doc.createElement('div');
  stat.className = 'sys-stat';
  stat.textContent = '—';
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'sys-spark');
  svg.setAttribute('viewBox', `0 0 ${String(SPARK_WIDTH)} ${String(SPARK_HEIGHT)}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(SVG_NS, 'path');
  svg.append(path);
  col.append(name, stat, svg);
  return { col, stat, path };
}

export function mountSection(target: HTMLElement, ctx: SystemSectionContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);

  const duo = doc.createElement('div');
  duo.className = 'sys-duo';
  duo.setAttribute('role', 'group');
  duo.setAttribute('aria-label', 'CPU and RAM usage over the last 5 minutes');
  const cpu = column(doc, 'cpu', 'CPU · 5 min');
  const ram = column(doc, 'ram', 'RAM · 5 min');
  duo.append(cpu.col, ram.col);
  target.replaceChildren(duo);

  let samples: UsageSample[] = [];
  let cpuLevel: number | null = null;
  let ramLevel: number | null = null;

  const draw = (): void => {
    const now = Date.now();
    pruneSamples(samples, now);
    const last = samples[samples.length - 1];
    const cpuNow = cpuLevel ?? last?.cpu ?? null;
    const ramNow = ramLevel ?? last?.ram ?? null;
    cpu.stat.textContent = cpuNow === null ? '—' : `${String(cpuNow)} %`;
    ram.stat.textContent = ramNow === null ? '—' : `${String(ramNow)} %`;
    cpu.path.setAttribute('d', sparkPath(samples, 'cpu', now));
    ram.path.setAttribute('d', sparkPath(samples, 'ram', now));
  };

  const onHistory = (payload: unknown): void => {
    // One bar per monitor may answer: keep the reply with the most samples.
    const received = readHistoryPayload(payload, Date.now());
    if (received.length <= samples.length) return;
    samples = received;
    draw();
  };

  const onLive = (): void => {
    recordLive(samples, cpuLevel, ramLevel, Date.now());
    draw();
  };

  const releases: (() => void)[] = [];
  let released = false;
  const cleanup = (): void => {
    if (released) return;
    released = true;
    for (const release of releases.splice(0).reverse()) release();
  };
  try {
    releases.push(ctx.on('history', onHistory));
    releases.push(
      ctx.providers.get('cpu').subscribe((output) => {
        cpuLevel = percent(field(output, 'usage'));
        onLive();
      }),
    );
    releases.push(
      ctx.providers.get('memory').subscribe((output) => {
        ramLevel = percent(field(output, 'usage'));
        onLive();
      }),
    );
    ctx.emit('history-request', {});
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
}
