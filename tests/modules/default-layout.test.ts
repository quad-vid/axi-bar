// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RegistryEntry } from '../../core/registry/registry';
import { validateManifest } from '../../core/sdk/validate';
import { computeLayout } from '../../core/slots/layout';

const modulesDir = new URL('../../modules/', import.meta.url);

function shippedEntries(): RegistryEntry[] {
  return (
    readdirSync(modulesDir, { withFileTypes: true })
      // Folders without a manifest (e.g. cpamc-quota) are skipped, as the build does.
      .filter((d) => d.isDirectory() && existsSync(new URL(`${d.name}/manifest.json`, modulesDir)))
      .map((d) => {
        const raw: unknown = JSON.parse(
          readFileSync(new URL(`${d.name}/manifest.json`, modulesDir), 'utf8'),
        );
        const result = validateManifest(raw);
        if (!result.ok) throw new Error(`${d.name}: ${result.errors.join('; ')}`);
        return {
          id: result.manifest.id,
          status: 'resolved',
          baseUrl: `../modules/${d.name}/`,
          manifest: result.manifest,
        } satisfies RegistryEntry;
      })
  );
}

describe('shipped default layout (PRD docs/prd.md:530)', () => {
  it('orders the right slot gpu-temp, system, power-net', () => {
    const right = computeLayout(shippedEntries()).right.map((p) => p.entry.id);
    const shipped = right.filter((id) => ['gpu-temp', 'system', 'power-net'].includes(id));
    expect(shipped).toEqual(['gpu-temp', 'system', 'power-net']);
  });

  it('puts systray just left of power-net, after system (PRD docs/prd.md:576)', () => {
    const right = computeLayout(shippedEntries()).right.map((p) => p.entry.id);
    const shipped = right.filter((id) => ['system', 'systray', 'power-net'].includes(id));
    expect(shipped).toEqual(['system', 'systray', 'power-net']);
  });

  it('ships the systray module with a bar entry and a panel file', () => {
    expect(existsSync(new URL('systray/index.ts', modulesDir))).toBe(true);
    expect(existsSync(new URL('systray/panel.ts', modulesDir))).toBe(true);
  });
});
