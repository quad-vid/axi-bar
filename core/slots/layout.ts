/**
 * Slots (PRD §4.2 #3, §7.1): places resolved modules into left/center/right.
 * Order: ids listed in `core.layout.<slot>` first, in the user's order; everything else goes to its
 * manifest `slot`, sorted by `priority` ascending (default 50) then by id. Pure.
 */
import type { RegistryEntry } from '../registry/registry';
import type { ModuleKind, SlotName } from '../sdk/types';

export const SLOT_NAMES: readonly SlotName[] = ['left', 'center', 'right'];
export const DEFAULT_PRIORITY = 50;

export type UserLayout = Partial<Record<SlotName, string[]>>;

export interface PlacedEntry {
  entry: RegistryEntry;
  kind: ModuleKind;
  /** `collapse: auto`: the bar may hide it when space runs out. */
  collapsible: boolean;
}

export type BarModel = Record<SlotName, PlacedEntry[]>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Extracts `layout` from the `core` settings section, ignoring anything malformed. */
export function readLayout(core: unknown): UserLayout {
  const layout = isRecord(core) ? core.layout : undefined;
  const out: UserLayout = {};
  if (!isRecord(layout)) return out;
  for (const slot of SLOT_NAMES) {
    const list = layout[slot];
    if (Array.isArray(list)) {
      out[slot] = (list as unknown[]).filter((id): id is string => typeof id === 'string');
    }
  }
  return out;
}

const place = (entry: RegistryEntry): PlacedEntry | null =>
  entry.manifest
    ? {
        entry,
        kind: entry.manifest.kind,
        collapsible: entry.manifest.collapse === 'auto',
      }
    : null;

export function computeLayout(entries: readonly RegistryEntry[], user: UserLayout = {}): BarModel {
  const eligible = new Map<string, RegistryEntry>();
  for (const entry of entries) {
    // Section-only modules (no `slot`) have no bar item: they never enter an island.
    if (entry.status === 'resolved' && entry.manifest?.slot) eligible.set(entry.id, entry);
  }

  const model: BarModel = { left: [], center: [], right: [] };
  const placed = new Set<string>();
  for (const slot of SLOT_NAMES) {
    for (const id of user[slot] ?? []) {
      const entry = eligible.get(id);
      const item = entry && !placed.has(id) ? place(entry) : null;
      if (!item) continue;
      placed.add(id);
      model[slot].push(item);
    }
  }

  const rest = [...eligible.values()]
    .filter((entry) => !placed.has(entry.id))
    .sort((a, b) => {
      const pa = a.manifest?.priority ?? DEFAULT_PRIORITY;
      const pb = b.manifest?.priority ?? DEFAULT_PRIORITY;
      return pa - pb || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  for (const entry of rest) {
    const item = place(entry);
    const slot = entry.manifest?.slot;
    if (item && slot) model[slot].push(item);
  }
  return model;
}
