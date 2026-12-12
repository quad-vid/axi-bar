import { describe, expect, it } from 'vitest';
import type { RegistryEntry } from '../registry/registry';
import { minimal } from '../sdk/manifest.fixtures';
import type { Manifest, ModuleStatus } from '../sdk/types';
import { moduleRows } from './modules';

function entry(
  id: string,
  status: ModuleStatus,
  patch: Partial<Manifest> = {},
  reason?: string,
): RegistryEntry {
  return {
    id,
    status,
    baseUrl: `../modules/${id}/`,
    manifest: { ...minimal('ui', id), ...patch },
    ...(reason !== undefined ? { reason } : {}),
  };
}

const none = { disabled: [] as string[] };

describe('moduleRows', () => {
  it('maps a resolved entry to an active row with manifest data', () => {
    const rows = moduleRows(
      [entry('clock', 'resolved', { name: 'Clock', version: '1.2.0', apiVersion: 1 })],
      none,
    );
    expect(rows).toEqual([
      {
        id: 'clock',
        name: 'Clock',
        version: '1.2.0',
        apiVersion: 1,
        status: 'active',
        permissions: [],
      },
    ]);
  });

  it.each<ModuleStatus>(['active', 'resolved', 'validated', 'failed'])(
    'a %s entry that is not disabled is active',
    (status) => {
      expect(moduleRows([entry('a-mod', status)], none)[0]?.status).toBe('active');
    },
  );

  it('an id in core.disabled is disabled', () => {
    const [row] = moduleRows([entry('clock', 'resolved')], { disabled: ['clock'] });
    expect(row?.status).toBe('disabled');
  });

  it('a registry entry with status disabled is disabled', () => {
    expect(moduleRows([entry('clock', 'disabled')], none)[0]?.status).toBe('disabled');
  });

  it('rejected carries the registry reason, and stays rejected even if listed in core.disabled', () => {
    const [row] = moduleRows([entry('bad-mod', 'rejected', {}, 'apiVersion 2 is not supported')], {
      disabled: ['bad-mod'],
    });
    expect(row?.status).toBe('rejected');
    expect(row?.reason).toBe('apiVersion 2 is not supported');
  });

  it('a dependent of a disabled module is rejected with the reason', () => {
    const rows = moduleRows(
      [entry('lib-mod', 'resolved'), entry('app-mod', 'resolved', { depends: ['lib-mod'] })],
      { disabled: ['lib-mod'] },
    );
    expect(rows.find((r) => r.id === 'lib-mod')?.status).toBe('disabled');
    const app = rows.find((r) => r.id === 'app-mod');
    expect(app?.status).toBe('rejected');
    expect(app?.reason).toBe('dependency "lib-mod" is disabled');
  });

  it('non-rejected rows have no reason key', () => {
    const [row] = moduleRows([entry('clock', 'resolved')], none);
    expect(row !== undefined && 'reason' in row).toBe(false);
  });

  it('a rejected entry without manifest falls back to the id as name, empty version, apiVersion 0', () => {
    const bare: RegistryEntry = {
      id: 'broken',
      status: 'rejected',
      reason: 'manifest.json: HTTP 404',
      baseUrl: '../modules/broken/',
    };
    expect(moduleRows([bare], none)).toEqual([
      {
        id: 'broken',
        name: 'broken',
        version: '',
        apiVersion: 0,
        status: 'rejected',
        reason: 'manifest.json: HTTP 404',
        permissions: [],
      },
    ]);
  });

  describe('permissions', () => {
    it('renders shell, provider, http (host:port without scheme), secret and toast in that order', () => {
      const [row] = moduleRows(
        [
          entry('quota', 'resolved', {
            permissions: {
              toast: true,
              secrets: ['codex-token'],
              http: ['http://127.0.0.1:8317', 'https://api.example.com'],
              providers: ['battery', 'network'],
              shell: ['explorer'],
            },
          }),
        ],
        none,
      );
      expect(row?.permissions).toEqual([
        'shell: explorer',
        'provider: battery',
        'provider: network',
        'http: 127.0.0.1:8317',
        'http: api.example.com',
        'secret: codex-token',
        'toast',
      ]);
    });

    it('no permissions → empty list; toast false → not listed', () => {
      expect(moduleRows([entry('a-mod', 'resolved')], none)[0]?.permissions).toEqual([]);
      expect(
        moduleRows([entry('a-mod', 'resolved', { permissions: { toast: false } })], none)[0]
          ?.permissions,
      ).toEqual([]);
    });
  });

  it('sorts active, disabled, rejected, then by id', () => {
    const rows = moduleRows(
      [
        entry('zeta', 'rejected', {}, 'x'),
        entry('beta', 'resolved'),
        entry('alpha', 'rejected', {}, 'x'),
        entry('gamma', 'resolved'),
        entry('delta', 'resolved'),
        entry('eps', 'disabled'),
      ],
      { disabled: ['delta'] },
    );
    expect(rows.map((r) => `${r.status}:${r.id}`)).toEqual([
      'active:beta',
      'active:gamma',
      'disabled:delta',
      'disabled:eps',
      'rejected:alpha',
      'rejected:zeta',
    ]);
  });

  it('does not mutate its input', () => {
    const entries = [entry('b-mod', 'resolved'), entry('a-mod', 'resolved')];
    moduleRows(entries, none);
    expect(entries.map((e) => e.id)).toEqual(['b-mod', 'a-mod']);
  });

  it('an empty registry gives no rows', () => {
    expect(moduleRows([], none)).toEqual([]);
  });
});
