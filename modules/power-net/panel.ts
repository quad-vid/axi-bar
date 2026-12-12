import type { PanelContext } from '../../core/sdk/types';
import {
  SPARK_HEIGHT,
  SPARK_WIDTH,
  batteryStatus,
  formatRate,
  networkButton,
  networkTitle,
  node,
  SPARK_MAX_SAMPLES,
  pruneSamples,
  readBattery,
  readNetwork,
  readRates,
  readTrafficPayload,
  renderSegments,
  runExec,
  sparkPaths,
  wifiIcon,
  type NetworkInfo,
  type TrafficSample,
} from './model';
import { ensureStyles } from './styles';

export type PowerNetPanelContext = Pick<
  PanelContext,
  'providers' | 'icons' | 'exec' | 'log' | 'payload'
>;

const SVG_NS = 'http://www.w3.org/2000/svg';

export function mountPanel(target: HTMLElement, ctx: PowerNetPanelContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);

  // --- battery card ---
  const batteryHead = node(doc, 'div', 'pn-card-h');
  batteryHead.style.color = 'var(--axi-green)';
  batteryHead.append(ctx.icons.render('battery'), node(doc, 'span', 'pn-dim', 'Battery'));
  const batteryBody = node(doc, 'div');
  const bigRow = node(doc, 'div', 'pn-row');
  const big = node(doc, 'span', 'pn-big');
  const health = node(doc, 'span', 'pn-dim');
  bigRow.append(big, health);
  const segs = node(doc, 'div', 'pn-segs');
  segs.setAttribute('aria-hidden', 'true');
  const status = node(doc, 'div', 'pn-dim');
  const noBattery = node(doc, 'div', 'pn-dim', 'No battery');
  batteryBody.append(bigRow, segs, status);
  const powerButton = button(doc, 'Power options', 'power-options');
  const batteryCard = node(doc, 'div', 'pn-card');
  batteryCard.dataset.card = 'battery';
  batteryCard.append(batteryHead, batteryBody, powerButton);

  // --- network card ---
  const networkHead = node(doc, 'div', 'pn-card-h');
  networkHead.style.color = 'var(--axi-teal)';
  const networkHeadIcon = node(doc, 'span');
  networkHead.append(networkHeadIcon, node(doc, 'span', 'pn-dim', 'Network'));
  const title = node(doc, 'span', 'pn-title');
  const signal = node(doc, 'span', 'pn-dim');
  const titleRow = node(doc, 'div', 'pn-row');
  titleRow.append(title, signal);
  const ipRow = node(doc, 'div', 'pn-row');
  const ip = node(doc, 'span', 'pn-mono');
  ipRow.append(node(doc, 'span', 'pn-dim', 'IP'), ip);

  const spark = doc.createElementNS(SVG_NS, 'svg');
  spark.setAttribute('class', 'pn-spark');
  spark.setAttribute('viewBox', `0 0 ${String(SPARK_WIDTH)} ${String(SPARK_HEIGHT)}`);
  spark.setAttribute('preserveAspectRatio', 'none');
  spark.setAttribute('role', 'img');
  spark.setAttribute('aria-label', 'Traffic over the last 5 minutes');
  const area = doc.createElementNS(SVG_NS, 'path');
  area.setAttribute('fill', 'var(--axi-accent)');
  area.setAttribute('fill-opacity', '0.14');
  const line = doc.createElementNS(SVG_NS, 'path');
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', 'var(--axi-accent)');
  line.setAttribute('stroke-width', '1.5');
  line.setAttribute('vector-effect', 'non-scaling-stroke');
  spark.append(area, line);

  const rateRow = node(doc, 'div', 'pn-row');
  const down = node(doc, 'span', 'pn-down');
  const up = node(doc, 'span', 'pn-up');
  rateRow.append(down, up);
  const networkButtonEl = node(doc, 'button', 'axi-chip pn-btn');
  networkButtonEl.type = 'button';
  let networkExec = 'wifi-settings';
  networkButtonEl.addEventListener('click', () => {
    runExec(ctx, networkExec);
  });
  const networkCard = node(doc, 'div', 'pn-card');
  networkCard.dataset.card = 'network';
  networkCard.append(networkHead, titleRow, ipRow, spark, rateRow, networkButtonEl);

  target.replaceChildren(batteryCard, networkCard);

  // --- state ---
  // The panel window is destroyed on close, so the bar keeps the history and hands it over.
  const samples: TrafficSample[] = readTrafficPayload(ctx.payload, Date.now());
  renderSpark(Date.now());

  function renderBattery(value: unknown): void {
    const info = readBattery(value);
    if (info.charge === undefined) {
      batteryBody.replaceChildren(noBattery);
      return;
    }
    batteryBody.replaceChildren(bigRow, segs, status);
    big.replaceChildren(String(Math.round(info.charge)), node(doc, 'small', undefined, '%'));
    health.textContent =
      info.health === undefined ? '' : `Health ${String(Math.round(info.health))} %`;
    renderSegments(segs, info.charge);
    status.textContent = batteryStatus(info);
  }

  function renderNetwork(info: NetworkInfo): void {
    networkHeadIcon.replaceChildren(wifiIcon(ctx.icons, info));
    title.textContent = networkTitle(info);
    signal.textContent =
      info.signal === undefined ? '' : `Signal ${String(Math.round(info.signal))} %`;
    ipRow.hidden = info.ip === undefined;
    ip.textContent = info.ip ?? '';
    const action = networkButton(info);
    networkExec = action.exec;
    networkButtonEl.textContent = action.label;
  }

  function renderSpark(now: number): void {
    const paths = sparkPaths(samples, now);
    area.setAttribute('d', paths?.area ?? '');
    line.setAttribute('d', paths?.line ?? '');
  }

  function onNetwork(value: unknown): void {
    const now = Date.now();
    renderNetwork(readNetwork(value));
    const rates = readRates(value);
    down.textContent = `↓ ${formatRate(rates?.down)}`;
    up.textContent = `↑ ${formatRate(rates?.up)}`;
    if (rates) samples.push({ at: now, bps: rates.down + rates.up });
    pruneSamples(samples, now);
    if (samples.length > SPARK_MAX_SAMPLES) samples.splice(0, samples.length - SPARK_MAX_SAMPLES);
    renderSpark(now);
  }

  const releases: (() => void)[] = [];
  let released = false;
  const cleanup = (): void => {
    if (released) return;
    released = true;
    for (const release of releases) release();
    samples.length = 0;
  };
  try {
    releases.push(ctx.providers.get('battery').subscribe(renderBattery));
    releases.push(ctx.providers.get('network').subscribe(onNetwork));
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;

  function button(document: Document, label: string, exec: string): HTMLButtonElement {
    const el = node(document, 'button', 'axi-chip pn-btn', label);
    el.type = 'button';
    el.addEventListener('click', () => {
      runExec(ctx, exec);
    });
    return el;
  }
}
