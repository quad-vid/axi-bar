import type { SectionContext } from '../../core/sdk/types';
import {
  formatRate,
  node,
  readBattery,
  readNetwork,
  readRates,
  remainingText,
  renderSegments,
  wifiIcon,
} from './model';
import { ensureStyles } from './styles';

export type PowerNetSectionContext = Pick<SectionContext, 'providers' | 'icons'>;

export function mountSection(target: HTMLElement, ctx: PowerNetSectionContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);

  const batteryRow = node(doc, 'div', 'pn-row');
  const stat = node(doc, 'span', 'pn-stat');
  const time = node(doc, 'span', 'pn-dim');
  const left = node(doc, 'span', 'pn-left');
  left.append(stat, time);
  const health = node(doc, 'span', 'pn-dim');
  batteryRow.append(left, health);
  const noBattery = node(doc, 'div', 'pn-dim', 'No battery');
  noBattery.hidden = true;
  const segs = node(doc, 'div', 'pn-segs');
  segs.setAttribute('aria-hidden', 'true');

  const networkRow = node(doc, 'div', 'pn-row');
  const name = node(doc, 'span', 'pn-icon-line');
  const icon = node(doc, 'span');
  const ssid = node(doc, 'span', 'pn-text');
  name.append(icon, ssid);
  const summary = node(doc, 'span', 'pn-dim');
  networkRow.append(name, summary);

  target.replaceChildren(batteryRow, noBattery, segs, networkRow);

  let signalText = '';
  let rateText = '';
  const renderSummary = (): void => {
    summary.textContent = [signalText, rateText].filter(Boolean).join(' · ');
  };

  function onBattery(value: unknown): void {
    const info = readBattery(value);
    const present = info.charge !== undefined;
    batteryRow.hidden = !present;
    segs.hidden = !present;
    noBattery.hidden = present;
    if (!present) return;
    stat.textContent = `${String(Math.round(info.charge ?? 0))} %`;
    time.textContent = remainingText(info) ? `· ${remainingText(info) ?? ''}` : '';
    health.textContent =
      info.health === undefined ? '' : `Health ${String(Math.round(info.health))} %`;
    renderSegments(segs, info.charge);
  }

  function onNetwork(value: unknown): void {
    const info = readNetwork(value);
    icon.replaceChildren(wifiIcon(ctx.icons, info));
    ssid.textContent =
      info.kind === 'wifi'
        ? (info.ssid ?? 'Wi-Fi')
        : info.kind === 'ethernet'
          ? 'Ethernet'
          : info.kind === 'disconnected'
            ? 'Disconnected'
            : '—';
    signalText = info.signal === undefined ? '' : `${String(Math.round(info.signal))} %`;
    const rates = readRates(value);
    rateText = `↓ ${formatRate(rates?.down)} ↑ ${formatRate(rates?.up)}`;
    renderSummary();
  }

  const releases: (() => void)[] = [];
  let released = false;
  const cleanup = (): void => {
    if (released) return;
    released = true;
    for (const release of releases) release();
  };
  try {
    releases.push(ctx.providers.get('battery').subscribe(onBattery));
    releases.push(ctx.providers.get('network').subscribe(onNetwork));
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
}
