<script lang="ts">
  // Settings window shell (PRD §7.2): navigation plus the Modules page with generated forms.
  import { onDestroy } from 'svelte';
  import type { RegistryEntry } from '../registry/registry';
  import type { Manifest } from '../sdk/types';
  import type { CoreSettings } from '../settings/document';
  import type { SettingsService } from '../settings/service';
  import { applyField, fieldsFromSchema, type FieldDescriptor } from './form';
  import LayoutPage from './LayoutPage.svelte';
  import type { ModuleRow, ModuleRowStatus } from './modules';

  interface Props {
    service: Pick<SettingsService, 'core' | 'module' | 'updateCore' | 'onCoreChange'>;
    entries: RegistryEntry[];
    rows: ModuleRow[];
    manifests: Manifest[];
    onClose: () => void;
  }

  const { service, entries, rows, manifests, onClose }: Props = $props();

  type Page = 'layout' | 'modules';
  let page = $state<Page>('modules');
  let selectedId = $state<string | undefined>(undefined);
  // svelte-ignore state_referenced_locally
  let core = $state(service.core());
  // svelte-ignore state_referenced_locally
  const bootDisabled = new Set(core.disabled);
  const overrides = $state<Record<string, Record<string, unknown>>>({});

  // svelte-ignore state_referenced_locally
  const off = service.onCoreChange((next) => {
    core = next;
  });
  onDestroy(off);

  const selected = $derived(rows.find((r) => r.id === selectedId) ?? rows[0]);
  const manifest = $derived(manifests.find((m) => m.id === selected?.id));
  const fields = $derived(manifest?.settings ? fieldsFromSchema(manifest.settings) : []);
  const values = $derived(
    selected
      ? (overrides[selected.id] ?? service.module(selected.id).get<Record<string, unknown>>())
      : {},
  );

  $effect(() => {
    const id = selected?.id;
    if (id === undefined) return;
    return service.module(id).onChange((value) => {
      overrides[id] = { ...(value as Record<string, unknown>) };
    });
  });

  /** Disabled by the user (live `core.disabled`) or by the registry at boot (not in the file). */
  function isDisabled(row: ModuleRow): boolean {
    return (
      core.disabled.includes(row.id) || (row.status === 'disabled' && !bootDisabled.has(row.id))
    );
  }

  function statusOf(row: ModuleRow): ModuleRowStatus {
    if (row.status === 'rejected') return 'rejected';
    return isDisabled(row) ? 'disabled' : 'active';
  }

  function valueAt(path: string[]): unknown {
    let cur: unknown = values;
    for (const key of path) {
      if (typeof cur !== 'object' || cur === null) return undefined;
      cur = (cur as Record<string, unknown>)[key];
    }
    return cur;
  }

  function change(field: FieldDescriptor, raw: unknown): void {
    if (!selected) return;
    const next = applyField(values, field, raw);
    overrides[selected.id] = next;
    service.module(selected.id).set(next);
  }

  function toggleEnabled(id: string, enable: boolean): void {
    service
      .updateCore((c) => {
        const rest = c.disabled.filter((v) => v !== id);
        c.disabled = enable ? rest : [...rest, id];
      })
      .catch(() => undefined);
  }

  const asList = (v: unknown): string => (Array.isArray(v) ? v.join('\n') : '');
  const asText = (v: unknown): string =>
    typeof v === 'string' || typeof v === 'number' ? String(v) : '';
</script>

{#snippet fieldRow(field: FieldDescriptor)}
  {#if field.kind === 'group'}
    <div class="group" role="group" aria-label={field.label}>
      <h5>{field.label}</h5>
      {#each field.children ?? [] as child (child.key)}
        {@render fieldRow(child)}
      {/each}
    </div>
  {:else}
    {@const current = valueAt(field.path)}
    <div class="field" data-field={field.path.join('.')}>
      <span class="lbl">
        <span>{field.label}</span>
        {#if field.description}<small>{field.description}</small>{/if}
      </span>
      {#if field.kind === 'switch'}
        <button
          type="button"
          role="switch"
          class="sw"
          aria-label={field.label}
          aria-checked={current === true}
          onclick={() => {
            change(field, current !== true);
          }}
        ></button>
      {:else if field.kind === 'slider'}
        <input
          type="range"
          aria-label={field.label}
          min={field.min}
          max={field.max}
          step={field.step}
          value={typeof current === 'number' ? current : field.min}
          oninput={(e) => {
            change(field, e.currentTarget.value);
          }}
        />
        <span class="val">{asText(current)}</span>
      {:else if field.kind === 'choice'}
        <div class="enum" role="radiogroup" aria-label={field.label}>
          {#each field.options ?? [] as option (option)}
            <button
              type="button"
              role="radio"
              class="axi-chip"
              aria-checked={current === option}
              onclick={() => {
                change(field, option);
              }}>{option}</button
            >
          {/each}
        </div>
      {:else if field.kind === 'secret'}
        <input type="password" aria-label={field.label} value="" autocomplete="off" />
        <button type="button" class="axi-chip" disabled>Save to Credential Manager</button>
        <small class="hint">Secrets arrive with M4.</small>
      {:else if field.kind === 'list'}
        <textarea
          aria-label={field.label}
          rows="3"
          value={asList(current)}
          oninput={(e) => {
            change(field, e.currentTarget.value.split('\n'));
          }}></textarea>
      {:else if field.kind === 'number'}
        <input
          type="number"
          aria-label={field.label}
          value={asText(current)}
          oninput={(e) => {
            change(field, e.currentTarget.value);
          }}
        />
      {:else}
        <input
          type="text"
          aria-label={field.label}
          value={asText(current)}
          oninput={(e) => {
            change(field, e.currentTarget.value);
          }}
        />
      {/if}
    </div>
  {/if}
{/snippet}

<div class="settings axi-island" role="dialog" aria-label="axi-bar settings">
  <nav class="s-nav" aria-label="Settings sections">
    <div class="s-brand">
      <span><span class="lam" aria-hidden="true">Λ</span>XI</span><span class="s-brand-label"
        >Settings</span
      >
    </div>
    <button
      type="button"
      class="axi-chip"
      aria-current={page === 'layout' ? 'page' : undefined}
      onclick={() => {
        page = 'layout';
      }}>Layout</button
    >
    <button
      type="button"
      class="axi-chip"
      aria-current={page === 'modules' ? 'page' : undefined}
      onclick={() => {
        page = 'modules';
      }}>Modules</button
    >
  </nav>

  <div class="s-main">
    <div class="s-top">
      <h2>{page === 'layout' ? 'Layout' : 'Modules'}</h2>
      <div class="acts">
        <button type="button" class="axi-chip close" aria-label="Close settings" onclick={onClose}
          >×</button
        >
      </div>
    </div>

    {#if page === 'layout'}
      <LayoutPage
        {entries}
        {core}
        updateCore={(mutate: (c: CoreSettings) => void) => service.updateCore(mutate)}
      />
    {:else}
      <div class="mods-wrap">
        <div class="mlist" role="listbox" aria-label="Installed modules">
          {#each rows as row (row.id)}
            {@const status = statusOf(row)}
            <button
              type="button"
              role="option"
              class="mitem"
              class:sel={row.id === selected?.id}
              aria-selected={row.id === selected?.id}
              onclick={() => {
                selectedId = row.id;
              }}
            >
              <span class="n">{row.name}</span>
              <span class="pill p-{status}">{status}</span>
              {#if row.status === 'rejected' && row.reason}
                <span class="why">{row.reason}</span>
              {/if}
            </button>
          {/each}
        </div>

        {#if selected}
          <section class="detail">
            <div class="d-head">
              <h3>{selected.id}</h3>
              <span class="axi-chip">v{selected.version}</span>
              <span class="axi-chip">api {selected.apiVersion}</span>
            </div>
            <p class="d-sub">{manifest?.description ?? selected.name}</p>
            {#if selected.status === 'rejected'}
              <p class="why">{selected.reason}</p>
            {:else}
              <div class="field">
                <span class="lbl">Enabled</span>
                <button
                  type="button"
                  role="switch"
                  class="sw"
                  aria-label="Enabled"
                  aria-checked={!isDisabled(selected)}
                  onclick={() => {
                    if (selected) toggleEnabled(selected.id, isDisabled(selected));
                  }}
                ></button>
              </div>
              {#if selected.permissions.length > 0}
                <div class="d-sec">
                  <h4>Permissions</h4>
                  <div class="perms">
                    {#each selected.permissions as permission (permission)}
                      <span class="axi-chip">{permission}</span>
                    {/each}
                  </div>
                </div>
              {/if}
              <div class="d-sec">
                <h4>Settings</h4>
                {#if fields.length === 0}
                  <p>This module has no settings.</p>
                {:else}
                  {#each fields as field (field.key)}
                    {@render fieldRow(field)}
                  {/each}
                {/if}
              </div>
            {/if}
          </section>
        {/if}
      </div>
    {/if}
  </div>
</div>
