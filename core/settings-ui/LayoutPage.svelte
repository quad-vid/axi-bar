<script lang="ts">
  // Settings "Layout" page (PRD §7.2): three columns, drag or keyboard reordering, undo,
  // import/export and a mini preview of the bar.
  import type { RegistryEntry } from '../registry/registry';
  import type { SlotName } from '../sdk/types';
  import type { CoreSettings, LayoutSettings } from '../settings/document';
  import {
    exportText,
    layoutColumns,
    moveItem,
    parseImport,
    toLayoutSettings,
    type LayoutColumns,
  } from './layout-edit';

  interface Props {
    entries: RegistryEntry[];
    core: CoreSettings;
    updateCore: (mutate: (core: CoreSettings) => void) => Promise<void>;
  }

  const { entries, core, updateCore }: Props = $props();

  interface Snapshot {
    layout: LayoutSettings;
    disabled?: string[];
  }

  const MAX_UNDO = 20;
  const SLOTS: { slot: SlotName; label: string }[] = [
    { slot: 'left', label: 'Left' },
    { slot: 'center', label: 'Center' },
    { slot: 'right', label: 'Right' },
  ];

  const columns = $derived(layoutColumns(entries, core));
  let undoStack = $state.raw<Snapshot[]>([]);
  let dragId = $state<string | null>(null);
  let overSlot = $state<SlotName | null>(null);
  let overIndex = $state(0);
  let status = $state('');
  let importOpen = $state(false);
  let importText = $state('');
  let importError = $state('');

  const write = (mutate: (c: CoreSettings) => void): void => {
    updateCore(mutate).catch(() => undefined);
  };

  const remember = (snapshot: Snapshot): void => {
    undoStack = [...undoStack, snapshot].slice(-MAX_UNDO);
  };

  function applyColumns(next: LayoutColumns): void {
    remember({ layout: toLayoutSettings(columns) });
    const layout = toLayoutSettings(next);
    write((c) => {
      c.layout = layout;
    });
  }

  function move(id: string, slot: SlotName, index: number): void {
    applyColumns(moveItem(columns, id, slot, index));
  }

  function toggle(id: string, enable: boolean): void {
    write((c) => {
      const rest = c.disabled.filter((v) => v !== id);
      c.disabled = enable ? rest : [...rest, id];
    });
  }

  function undo(): void {
    const snapshot = undoStack.at(-1);
    if (!snapshot) return;
    undoStack = undoStack.slice(0, -1);
    write((c) => {
      c.layout = snapshot.layout;
      if (snapshot.disabled) c.disabled = snapshot.disabled;
    });
  }

  async function exportLayout(): Promise<void> {
    try {
      await navigator.clipboard.writeText(exportText(core));
      status = 'Copied layout to the clipboard.';
    } catch {
      status = 'Could not copy the layout.';
    }
  }

  function applyImport(): void {
    const result = parseImport(importText);
    if (!result.ok) {
      importError = 'That is not a valid layout.';
      return;
    }
    remember({ layout: toLayoutSettings(columns), disabled: [...$state.snapshot(core.disabled)] });
    write((c) => {
      c.layout = result.layout;
      c.disabled = result.disabled;
    });
    importOpen = false;
    importText = '';
    importError = '';
  }

  function cancelImport(): void {
    importOpen = false;
    importText = '';
    importError = '';
  }

  const DRAG_THRESHOLD = 4;
  let press: { id: string; x: number; y: number; pointerId: number; el: HTMLElement } | null = null;

  const slotAt = (x: number, y: number): SlotName | null => {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-slot]');
    return (hit?.dataset.slot as SlotName | undefined) ?? null;
  };

  /** Insert index among the column's rows (the dragged one excluded), by row midpoints. */
  const indexIn = (slot: SlotName, y: number, id: string): number => {
    const col = document.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
    if (!col) return 0;
    const rows = [...col.querySelectorAll<HTMLElement>('li.mod')].filter(
      (li) => li.dataset.id !== id,
    );
    let index = 0;
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (y > (r.top + r.bottom) / 2) index += 1;
    }
    return index;
  };

  function endDrag(): void {
    document.removeEventListener('keydown', onDragKey, true);
    press = null;
    dragId = null;
    overSlot = null;
    overIndex = 0;
  }

  function onDragKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    endDrag();
  }

  function onRowDown(event: PointerEvent, id: string): void {
    if (event.button !== 0 || press) return;
    if ((event.target as Element).closest('button')) return;
    press = {
      id,
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
      el: event.currentTarget as HTMLElement,
    };
  }

  function onRowMove(event: PointerEvent): void {
    if (!press) return;
    if (dragId === null) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= DRAG_THRESHOLD) return;
      dragId = press.id;
      document.addEventListener('keydown', onDragKey, true);
      try {
        press.el.setPointerCapture(press.pointerId);
      } catch {
        /* capture is best effort */
      }
    }
    const slot = slotAt(event.clientX, event.clientY);
    overSlot = slot;
    overIndex = slot ? indexIn(slot, event.clientY, dragId) : 0;
  }

  function onRowUp(event: PointerEvent): void {
    if (!press) return;
    const id = dragId;
    const slot = id === null ? null : slotAt(event.clientX, event.clientY);
    const index = slot && id !== null ? indexIn(slot, event.clientY, id) : 0;
    endDrag();
    if (id !== null && slot) move(id, slot, index);
  }

  const dragName = $derived(
    SLOTS.flatMap(({ slot }) => columns[slot]).find((i) => i.id === dragId)?.name ?? '',
  );
  /** Whether the placeholder goes before row `index` (counting every row but the dragged one). */
  const dropAt = (slot: SlotName, index: number): boolean => {
    if (dragId === null || overSlot !== slot) return false;
    const rows = columns[slot];
    if (index < rows.length && rows[index]!.id === dragId) return false;
    const visible = rows.slice(0, index).filter((i) => i.id !== dragId).length;
    const total = rows.filter((i) => i.id !== dragId).length;
    return index === rows.length ? overIndex === total : overIndex === visible;
  };
  const countOf = (slot: SlotName): number => columns[slot].length;
</script>

<div class="l-top">
  <div class="acts">
    <button type="button" class="axi-chip" disabled={undoStack.length === 0} onclick={undo}
      >Undo</button
    >
    <button
      type="button"
      class="axi-chip"
      onclick={() => {
        importOpen = true;
      }}>Import</button
    >
    <button
      type="button"
      class="axi-chip"
      onclick={() => {
        void exportLayout();
      }}>Export</button
    >
  </div>
  {#if status}<span class="l-status" role="status">{status}</span>{/if}
</div>

{#if importOpen}
  <div class="l-import" role="group" aria-label="Import layout dialog">
    <textarea
      aria-label="Import layout"
      rows="6"
      bind:value={importText}
      oninput={() => {
        importError = '';
      }}></textarea>
    {#if importError}<p class="why" role="alert">{importError}</p>{/if}
    <div class="acts">
      <button type="button" class="axi-chip" onclick={applyImport}>Apply</button>
      <button type="button" class="axi-chip" onclick={cancelImport}>Cancel</button>
    </div>
  </div>
{/if}

<div class="preview">
  <div class="mini" aria-label="Bar preview" role="group">
    {#each SLOTS as { slot } (slot)}
      <div class="isl axi-island">
        {#each columns[slot].filter((i) => i.enabled) as item (item.id)}
          <span class="axi-chip">{item.name}</span>
        {/each}
      </div>
    {/each}
  </div>
  <span class="preview-label">Preview · 60 %</span>
</div>

<div class="cols">
  {#each SLOTS as { slot, label } (slot)}
    <section
      class="col"
      class:over={overSlot === slot && dragId !== null}
      role="group"
      aria-label={label}
      data-slot={slot}
    >
      <h3>{label} <span>{countOf(slot)}</span></h3>
      <ul class="mods" role="list">
        {#each columns[slot] as item, index (item.id)}
          {#if dropAt(slot, index)}
            <li class="drop" role="presentation">Drop here · {dragName}</li>
          {/if}
          <li
            class="mod"
            class:off={!item.enabled}
            class:lifted={dragId === item.id}
            data-id={item.id}
            onpointerdown={(e) => {
              onRowDown(e, item.id);
            }}
            onpointermove={onRowMove}
            onpointerup={onRowUp}
            onpointercancel={endDrag}
          >
            <span class="grip" aria-hidden="true">⠿</span>
            <span class="name">{item.name}</span>
            <span class="id">{item.id}</span>
            <span class="moves">
              <button
                type="button"
                class="mv"
                aria-label="Move {item.name} up"
                disabled={index === 0}
                onclick={() => {
                  move(item.id, slot, index - 1);
                }}>↑</button
              >
              <button
                type="button"
                class="mv"
                aria-label="Move {item.name} down"
                disabled={index === columns[slot].length - 1}
                onclick={() => {
                  move(item.id, slot, index + 1);
                }}>↓</button
              >
              {#each SLOTS.filter((s) => s.slot !== slot) as other (other.slot)}
                <button
                  type="button"
                  class="mv"
                  aria-label="Move {item.name} to {other.label}"
                  title="Move to {other.label}"
                  onclick={() => {
                    move(item.id, other.slot, columns[other.slot].length);
                  }}>{other.label.charAt(0)}</button
                >
              {/each}
            </span>
            <button
              type="button"
              role="switch"
              class="sw"
              aria-label={item.name}
              aria-checked={item.enabled}
              onclick={() => {
                toggle(item.id, !item.enabled);
              }}
            ></button>
          </li>
        {/each}
        {#if dropAt(slot, columns[slot].length)}
          <li class="drop" role="presentation">Drop here · {dragName}</li>
        {/if}
      </ul>
    </section>
  {/each}
</div>
