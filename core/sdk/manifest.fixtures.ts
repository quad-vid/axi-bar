/**
 * Shared manifest fixtures for tests (PRD §5.4, §6.1.1, §10.5).
 * Not imported by runtime code.
 */
import type { Manifest } from './types';

/** PRD §5.4. Note: `args` is an array here (types.ts is the source of truth; the PRD prints a string). */
export const powerNet: Manifest = {
  id: 'power-net',
  name: 'Battery and network',
  version: '1.0.0',
  apiVersion: 1,
  kind: 'ui',
  slot: 'right',
  priority: 30,
  collapse: 'never',
  entry: 'index.js',
  panel: 'panel.js',
  panelMode: 'user',
  sidebarSection: { entry: 'section.js', title: 'Power and network', order: 10 },
  actions: { click: 'openPanel', rightClick: 'exec:wifi-settings' },
  execs: {
    'wifi-settings': { program: 'explorer', args: ['ms-settings:network-wifi'] },
    'power-settings': { program: 'explorer', args: ['ms-settings:powersleep'] },
  },
  permissions: { shell: ['explorer'], providers: ['battery', 'network'] },
  settings: {
    type: 'object',
    properties: {
      showPercent: { type: 'boolean', default: true, title: 'Show percentage' },
      showWifiName: { type: 'boolean', default: false, title: 'Show network name' },
      lowThreshold: {
        type: 'integer',
        default: 20,
        minimum: 5,
        maximum: 50,
        title: 'Low battery (%)',
      },
      criticalThreshold: {
        type: 'integer',
        default: 10,
        minimum: 1,
        maximum: 30,
        title: 'Critical battery (%)',
      },
      hideBatteryIfNone: { type: 'boolean', default: true, title: 'Hide battery if none' },
    },
  },
};

/** PRD §6.1.1 (completed with the required manifest fields). */
export const gpuTemp: Manifest = {
  id: 'gpu-temp',
  name: 'GPU temperature',
  version: '1.0.0',
  apiVersion: 1,
  kind: 'script',
  slot: 'right',
  command: {
    program: 'nvidia-smi',
    args: ['--query-gpu=temperature.gpu', '--format=csv,noheader'],
    interval: 10000,
    output: 'text',
    map: { text: '{data.text}°', icon: 'thermometer', tooltip: 'GPU {data.text} °C' },
  },
  permissions: { shell: ['nvidia-smi'] },
};

/** PRD §10.5. */
export const quota: Manifest = {
  id: 'quota',
  name: 'AI quotas',
  version: '0.1.0',
  apiVersion: 1,
  kind: 'ui',
  description: 'Limits of your AI plans, read from the cpa-quota-api-extension plugin',
  slot: 'right',
  priority: 20,
  collapse: 'auto',
  entry: 'index.js',
  panel: 'panel.js',
  panelMode: 'popover',
  sidebarSection: { entry: 'section.js', title: 'AI quotas', order: 25 },
  actions: { click: 'openPanel', rightClick: 'openSidebar' },
  permissions: {
    http: ['http://127.0.0.1:8317'],
    secrets: ['cpa-management-key'],
    toast: true,
  },
  settings: {
    type: 'object',
    properties: {
      baseUrl: { type: 'string', default: 'http://127.0.0.1:8317', title: 'CLIProxyAPI URL' },
      managementKey: {
        type: 'string',
        default: '',
        title: 'Management key',
        'x-axi-secret': 'cpa-management-key',
      },
      refreshSeconds: {
        type: 'integer',
        default: 120,
        minimum: 60,
        maximum: 900,
        title: 'Read the plugin every (s)',
      },
      warnBelow: { type: 'integer', default: 25, minimum: 5, maximum: 50, title: 'Warn below (%)' },
      criticalBelow: {
        type: 'integer',
        default: 10,
        minimum: 1,
        maximum: 30,
        title: 'Critical below (%)',
      },
      hidden: {
        type: 'array',
        items: { type: 'string' },
        default: [],
        title: 'Hidden accounts (auth_index)',
      },
      notify: {
        type: 'object',
        title: 'Windows notifications',
        properties: {
          quotaCritical: { type: 'boolean', default: true, title: 'Quota below critical' },
          rateLimited: { type: 'boolean', default: true, title: 'Account limited (429)' },
          unauthorized: { type: 'boolean', default: true, title: 'Account unauthorized' },
          degraded: { type: 'boolean', default: false, title: 'Account degraded' },
          recovery: { type: 'boolean', default: false, title: 'When it recovers' },
        },
      },
    },
  },
};

/** M3-3b: a module that only contributes a sidebar section (no bar item, so no `slot`). */
export const sectionOnly: Manifest = {
  id: 'section-only',
  name: 'Section only',
  version: '1.0.0',
  apiVersion: 1,
  kind: 'ui',
  entry: 'index.js',
  sidebarSection: { entry: 'section.js', title: 'Section only', order: 1 },
};

/** Smallest valid manifest of each kind. */
export function minimal(kind: 'script' | 'stream' | 'ui', id = 'sample'): Manifest {
  const base = {
    id,
    name: 'Sample',
    version: '0.1.0',
    apiVersion: 1,
    kind,
    slot: 'left',
  } as const;
  if (kind === 'ui') return { ...base, entry: 'index.js' };
  if (kind === 'stream') return { ...base, command: { program: 'cmd', args: ['/c', 'echo'] } };
  return { ...base, command: { program: 'cmd', args: ['/c', 'echo'], interval: 1000 } };
}
