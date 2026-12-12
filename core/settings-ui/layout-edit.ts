/** Pure helpers behind the settings "Layout" page (PRD §7.2): columns, moves, import/export. */
import type { RegistryEntry } from '../registry/registry';
import type { SlotName } from '../sdk/types';
import type { CoreSettings, LayoutSettings } from '../settings/document';
import { computeLayout, readLayout, SLOT_NAMES } from '../slots/layout';

export interface LayoutItem {
  id: string;
  name: string;
  enabled: boolean;
}

export type LayoutColumns = Record<SlotName, LayoutItem[]>;

export type ImportResult =
  { ok: true; layout: LayoutSettings; disabled: string[] } | { ok: false; error: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : [];

/**
 * Bar order (computeLayout) including disabled modules, so they can be re-enabled. Section-only
 * modules and rejected entries have no bar item and are left out.
 */
export function layoutColumns(
  entries: readonly RegistryEntry[],
  core: Pick<CoreSettings, 'layout' | 'disabled'>,
): LayoutColumns {
  const userOff = new Set(core.disabled);
  const live = new Set(entries.filter((e) => e.status === 'resolved').map((e) => e.id));
  const eligible = entries.map((e): RegistryEntry =>
    e.status === 'disabled' ? { ...e, status: 'resolved' } : e,
  );
  const model = computeLayout(eligible, readLayout(core));
  const column = (slot: SlotName): LayoutItem[] =>
    model[slot].map(({ entry }) => ({
      id: entry.id,
      name: entry.manifest?.name ?? entry.id,
      enabled: live.has(entry.id) && !userOff.has(entry.id),
    }));
  return { left: column('left'), center: column('center'), right: column('right') };
}

/** Moves `id` to `toSlot` at `toIndex` (position in the resulting column, clamped). Immutable. */
export function moveItem(
  columns: LayoutColumns,
  id: string,
  toSlot: SlotName,
  toIndex: number,
): LayoutColumns {
  const next: LayoutColumns = {
    left: [...columns.left],
    center: [...columns.center],
    right: [...columns.right],
  };
  let moved: LayoutItem | undefined;
  for (const slot of SLOT_NAMES) {
    const at = next[slot].findIndex((i) => i.id === id);
    if (at >= 0) [moved] = next[slot].splice(at, 1);
  }
  if (!moved) return next;
  const target = next[toSlot];
  target.splice(Math.min(Math.max(toIndex, 0), target.length), 0, moved);
  return next;
}

export function toLayoutSettings(columns: LayoutColumns): Required<LayoutSettings> {
  return {
    left: columns.left.map((i) => i.id),
    center: columns.center.map((i) => i.id),
    right: columns.right.map((i) => i.id),
  };
}

export function parseImport(text: string): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The text is not valid JSON.' };
  }
  if (!isRecord(raw)) return { ok: false, error: 'Expected an object with layout and disabled.' };
  const { layout: rawLayout = {}, disabled: rawDisabled = [] } = raw;
  if (!isRecord(rawLayout) || !Array.isArray(rawDisabled)) {
    return { ok: false, error: 'Expected an object with layout and disabled.' };
  }
  const layout: LayoutSettings = {};
  for (const slot of SLOT_NAMES) {
    if (Array.isArray(rawLayout[slot])) layout[slot] = strings(rawLayout[slot]);
  }
  return { ok: true, layout, disabled: strings(rawDisabled) };
}

export function exportText(core: Pick<CoreSettings, 'layout' | 'disabled'>): string {
  return JSON.stringify({ layout: core.layout, disabled: core.disabled }, null, 2);
}
