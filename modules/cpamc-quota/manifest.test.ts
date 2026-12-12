import { describe, expect, it } from 'vitest';
import { validateManifest } from '../../core/sdk';
import { fieldsFromSchema } from '../../core/settings-ui/form';
import { defaultsFromSchema } from '../../core/slots/context';
import { computeLayout } from '../../core/slots/layout';
import type { RegistryEntry } from '../../core/registry/registry';
import { DEFAULT_SETTINGS, resolveSettings } from './quota/logic';
import manifest from './manifest.json';

describe('quota manifest', () => {
  it('is accepted by the validator', () => {
    const result = validateManifest(manifest);
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(result).toMatchObject({
      ok: true,
      manifest: { id: 'cpamc-quota', apiVersion: 1, kind: 'ui', slot: 'right', entry: 'index.js' },
    });
  });

  it('declares the panel, the sidebar section and exactly the permissions it needs', () => {
    expect(manifest.panel).toBe('panel.js');
    expect(manifest.sidebarSection).toEqual({
      entry: 'section.js',
      title: 'AI quotas',
      order: 25,
    });
    expect(manifest.permissions).toEqual({
      http: ['http://127.0.0.1:8317'],
      secrets: ['cpa-management-key'],
      toast: true,
    });
  });

  it('keeps the default baseUrl inside the declared origin', () => {
    const defaults = defaultsFromSchema(validatedSettings());
    const base = new URL(String(defaults.baseUrl));
    expect(manifest.permissions.http).toContain(base.origin);
    expect(base.pathname).toBe('/v0/management/plugins/cpa-quota-api-extension/v1');
  });

  it('has defaults that match resolveSettings (nested notify group)', () => {
    const defaults = defaultsFromSchema(validatedSettings());
    expect(defaults).toMatchObject({ refreshSeconds: 120, warnBelow: 25, criticalBelow: 10 });
    expect(resolveSettings(defaults)).toEqual(DEFAULT_SETTINGS);
  });

  it('bounds refreshSeconds to 60-900 and binds the key field to the secret', () => {
    const props = manifest.settings.properties;
    expect(props.refreshSeconds).toMatchObject({ type: 'integer', minimum: 60, maximum: 900 });
    expect(props.managementKey['x-axi-secret']).toBe('cpa-management-key');
    const fields = fieldsFromSchema(validatedSettings());
    expect(fields.find((f) => f.key === 'managementKey')?.kind).toBe('secret');
    const notify = fields.find((f) => f.key === 'notify');
    expect(notify?.kind).toBe('group');
    expect(notify?.children?.map((c) => c.key)).toEqual([
      'quotaCritical',
      'rateLimited',
      'unauthorized',
      'degraded',
      'recovery',
    ]);
  });

  it('sits left of power-net in the right slot', () => {
    const entry = (id: string, priority: number): RegistryEntry => ({
      id,
      status: 'resolved',
      baseUrl: `../modules/${id}/`,
      manifest: { ...validated(), id, priority },
    });
    const right = computeLayout([
      entry('power-net', 90),
      entry('cpamc-quota', manifest.priority),
    ]).right.map((p) => p.entry.id);
    expect(right).toEqual(['cpamc-quota', 'power-net']);
  });
});

function validated() {
  const result = validateManifest(manifest);
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.manifest;
}

function validatedSettings() {
  const settings = validated().settings;
  if (!settings) throw new Error('no settings');
  return settings;
}
