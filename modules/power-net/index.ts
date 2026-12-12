import type { ModuleContext } from '../../core/sdk';
import {
  SPARK_MAX_SAMPLES,
  percent,
  pruneSamples,
  readNetwork,
  readRates,
  record,
  type TrafficSample,
} from './model';

type PowerNetContext = Pick<ModuleContext, 'providers' | 'icons' | 'settings' | 'openPanel'>;

const BASE_LABEL = 'Power and network';

let cleanup: (() => void) | undefined;

export function mount(el: HTMLElement, ctx: PowerNetContext): void {
  unmount();
  const doc = el.ownerDocument;
  // The core does not implement manifest `actions`, so the chip is a button that opens the panel.
  const chip = doc.createElement('button');
  chip.type = 'button';
  chip.className = 'axi-chip power-net';
  chip.setAttribute('aria-label', BASE_LABEL);
  // The panel window is destroyed on close, so the always-alive bar keeps the traffic history
  // and hands a copy over on open.
  const history: TrafficSample[] = [];
  const onClick = (): void => {
    ctx.openPanel({ traffic: history.map((sample) => ({ ...sample })) });
  };
  chip.addEventListener('click', onClick);

  function indicator(label: string, icon: SVGElement | HTMLElement, className: string) {
    const node = doc.createElement('span');
    node.className = className;
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', label);
    node.append(icon);
    return node;
  }

  let battery: unknown;
  let settings = record(ctx.settings.get());
  let batteryIcon: HTMLElement | undefined;
  let networkIcon: HTMLElement | undefined;
  let ssid: string | undefined;
  let batteryText: string | undefined;
  let networkDescription: string | undefined;
  let batteryDescription: string | undefined;

  function text(className: string, value: string, color?: string) {
    const span = doc.createElement('span');
    span.className = className;
    span.textContent = value;
    if (color) span.style.color = color;
    return span;
  }

  // The bar document does not load styles.ts, so the SSID truncates through inline styles.
  function ssidSpan(value: string) {
    const span = text('ssid', value, 'var(--axi-text)');
    span.style.display = 'inline-block';
    span.style.maxWidth = '140px';
    span.style.overflow = 'hidden';
    span.style.textOverflow = 'ellipsis';
    span.style.whiteSpace = 'nowrap';
    span.style.verticalAlign = 'bottom';
    return span;
  }

  function updateChip() {
    // Artboard 01: wifi icon, SSID, battery icon, percent.
    const showSsid =
      settings?.showSsid !== false && networkIcon !== undefined && ssid !== undefined;
    const showPercent = settings?.showPercent !== false && batteryIcon !== undefined;
    chip.replaceChildren(
      ...[
        networkIcon,
        showSsid ? ssidSpan(ssid ?? '') : undefined,
        batteryIcon,
        showPercent && batteryText !== undefined ? text('value', batteryText) : undefined,
      ].filter((child) => child !== undefined),
    );
    const network =
      showSsid && networkDescription?.startsWith('Wi-Fi,')
        ? `Wi-Fi ${ssid ?? ''}${networkDescription.slice('Wi-Fi'.length)}`
        : networkDescription;
    const description = [network, batteryDescription].filter((part) => part !== undefined);
    chip.setAttribute(
      'aria-label',
      description.length ? `${BASE_LABEL}: ${description.join('; ')}` : BASE_LABEL,
    );
    if (!chip.childElementCount) chip.remove();
    else if (chip.parentNode !== el) el.append(chip);
  }

  function updateBattery() {
    const output = record(battery);
    const charge = percent(output?.chargePercent);
    batteryText = charge === undefined ? undefined : `${String(Math.round(charge))}%`;
    if (charge === undefined && settings?.hideBatteryIfNone !== false) {
      batteryIcon = undefined;
      batteryDescription = undefined;
    } else {
      const charging =
        typeof output?.isCharging === 'boolean' ? output.isCharging : output?.state === 'charging';
      const low = percent(settings?.lowThreshold) ?? 20;
      const critical = percent(settings?.criticalThreshold) ?? 10;
      let className = 'power-net-battery';
      if (charge === undefined) className += ' axi-state-muted';
      else if (charge < critical) className += ' axi-state-critical';
      else if (charge < low) className += ' axi-state-warning';
      const label =
        charge === undefined ? 'Battery unavailable' : `Battery: ${Math.round(charge)}%`;
      const summary =
        charge === undefined ? 'battery unavailable' : `battery ${String(Math.round(charge))}%`;
      batteryDescription = charging ? `${summary}, charging` : summary;
      batteryIcon = indicator(
        charging ? `${label}, charging` : label,
        ctx.icons.render(
          'battery',
          charge === undefined ? { charging } : { level: charge / 100, charging },
        ),
        className,
      );
      if (charging && charge !== undefined && charge >= Math.max(critical, low)) {
        batteryIcon.style.color = 'var(--axi-green)';
      }
    }
    updateChip();
  }

  function updateNetwork(value: unknown) {
    const output = record(value);
    const type = record(output?.defaultInterface)?.type;
    ssid = type === 'wifi' ? readNetwork(value).ssid : undefined;
    const rates = readRates(value);
    if (rates) {
      const now = Date.now();
      history.push({ at: now, bps: rates.down + rates.up });
      pruneSamples(history, now);
      if (history.length > SPARK_MAX_SAMPLES) history.splice(0, history.length - SPARK_MAX_SAMPLES);
    }
    if (type === 'wifi') {
      const strength = percent(record(output?.defaultGateway)?.signalStrength);
      // The SSID is added in updateChip, which knows the showSsid setting.
      networkDescription = `Wi-Fi, ${
        strength === undefined ? 'signal unavailable' : `${String(Math.round(strength))}% signal`
      }`;
      const label =
        strength === undefined
          ? 'Wi-Fi, signal unavailable'
          : `Wi-Fi: ${Math.round(strength)}% signal`;
      networkIcon = indicator(
        label,
        ctx.icons.render('wifi', strength === undefined ? undefined : { level: strength / 100 }),
        'power-net-network',
      );
      networkIcon.style.color = 'var(--axi-teal)';
    } else if (type === 'ethernet') {
      networkDescription = 'Ethernet';
      networkIcon = indicator('Ethernet', ctx.icons.render('ethernet'), 'power-net-network');
    } else if (output?.defaultInterface === null) {
      networkDescription = 'network disconnected';
      networkIcon = indicator(
        'Network disconnected',
        ctx.icons.render('wifi', { off: true }),
        'power-net-network axi-state-muted',
      );
    } else {
      // No snapshot or an unrecognized route is not evidence of disconnection.
      networkDescription = undefined;
      networkIcon = undefined;
    }
    updateChip();
  }

  // Backoff and errorMap handling belong to the runtime; the SDK exposes only the latest output.
  const releases: (() => void)[] = [];
  cleanup = () => {
    try {
      for (const release of releases) release();
    } finally {
      chip.removeEventListener('click', onClick);
      chip.remove();
      history.length = 0;
    }
  };
  try {
    releases.push(
      ctx.providers.get('battery').subscribe((value) => {
        battery = value;
        updateBattery();
      }),
    );
    releases.push(ctx.providers.get('network').subscribe(updateNetwork));
    releases.push(
      ctx.settings.onChange((value) => {
        settings = record(value);
        updateBattery();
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
