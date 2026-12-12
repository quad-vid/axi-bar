/** Rows of the settings "Modules" page, derived from the registry (PRD §7.2). */
import { applyDisabled, type RegistryEntry } from '../registry/registry';
import type { Permissions } from '../sdk/types';
import type { CoreSettings } from '../settings/document';

export type ModuleRowStatus = 'active' | 'disabled' | 'rejected';

export interface ModuleRow {
  id: string;
  name: string;
  version: string;
  apiVersion: number;
  status: ModuleRowStatus;
  reason?: string;
  permissions: string[];
}

const ORDER: Record<ModuleRowStatus, number> = { active: 0, disabled: 1, rejected: 2 };

function origin(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function describePermissions(p: Permissions | undefined): string[] {
  if (!p) return [];
  return [
    ...(p.shell ?? []).map((s) => `shell: ${s}`),
    ...(p.providers ?? []).map((s) => `provider: ${s}`),
    ...(p.http ?? []).map((s) => `http: ${origin(s)}`),
    ...(p.secrets ?? []).map((s) => `secret: ${s}`),
    ...(p.toast === true ? ['toast'] : []),
  ];
}

export function moduleRows(
  entries: RegistryEntry[],
  core: Pick<CoreSettings, 'disabled'>,
): ModuleRow[] {
  const rows = applyDisabled(entries, core.disabled).map((entry): ModuleRow => {
    const { manifest } = entry;
    const status: ModuleRowStatus =
      entry.status === 'rejected'
        ? 'rejected'
        : entry.status === 'disabled' || core.disabled.includes(entry.id)
          ? 'disabled'
          : 'active';
    const row: ModuleRow = {
      id: entry.id,
      name: manifest?.name ?? entry.id,
      version: manifest?.version ?? '',
      apiVersion: manifest?.apiVersion ?? 0,
      status,
      permissions: describePermissions(manifest?.permissions),
    };
    if (status === 'rejected' && entry.reason !== undefined) row.reason = entry.reason;
    return row;
  });
  return rows.sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.id.localeCompare(b.id));
}
