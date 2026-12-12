<script lang="ts">
  // The real bar (PRD §4.2, §4.6): three Aurora islands fed from a BarModel.
  import { renderIcon } from '../icons/render';
  import type { BarModel } from '../slots/layout';
  import type { BarRuntime } from './runtime';
  import ItemView from '../slots/ItemView.svelte';
  import ModuleHostView from '../slots/ModuleHost.svelte';

  interface Props {
    model: BarModel;
    /** Runtime per module id; an entry without one (failed to start) is skipped. */
    runtimes?: Record<string, BarRuntime>;
    /** Whether a sidebar is open anywhere (drives `aria-pressed` of the toggle button). */
    sidebarOpen?: boolean;
    onToggleSidebar?: () => void;
    onOpenSettings?: () => void;
  }

  const {
    model,
    runtimes = {},
    sidebarOpen = false,
    onToggleSidebar,
    onOpenSettings,
  }: Props = $props();

  /** Svelte action: draws the core sidebar icon inside the node. */
  function sidebarIcon(node: HTMLElement): void {
    node.replaceChildren(renderIcon('sidebar_toggle'));
  }
</script>

{#snippet entries(list: BarModel['left'])}
  {#each list as placed (placed.entry.id)}
    {@const runtime = runtimes[placed.entry.id]}
    {#if runtime}
      <span
        class="slot-item"
        data-module={placed.entry.id}
        data-module-id={placed.entry.id}
        data-collapsible={placed.collapsible}
      >
        {#if 'host' in runtime}
          <ModuleHostView host={runtime.host} id={placed.entry.id} />
        {:else}
          <ItemView
            view={runtime.view}
            {...runtime.onaction ? { onaction: runtime.onaction } : {}}
          />
        {/if}
      </span>
    {/if}
  {/each}
{/snippet}

<header class="bar" aria-label="axi-bar">
  <nav class="axi-island island" data-island="left" aria-label="Workspaces">
    <button
      class="axi-chip logo"
      type="button"
      aria-label="ΛXI, axi menu"
      onclick={() => onOpenSettings?.()}
    >
      <span class="lam" aria-hidden="true">Λ</span><span aria-hidden="true">XI</span>
    </button>
    {@render entries(model.left)}
  </nav>

  <div class="axi-island island" data-island="center">
    {@render entries(model.center)}
  </div>

  <div class="axi-island island" data-island="right">
    {@render entries(model.right)}
    <button
      class="axi-chip chip sb-toggle"
      type="button"
      aria-label="Toggle control center"
      title="Control center"
      aria-pressed={sidebarOpen}
      onclick={() => onToggleSidebar?.()}
      use:sidebarIcon
    ></button>
  </div>
</header>

<style>
  .bar {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 8px;
    align-items: center;
    height: var(--axi-bar-height);
    margin-top: 4px;
    padding: 0 6px;
  }

  .island {
    display: flex;
    align-items: center;
    height: 100%;
    padding: 0 5px;
    gap: 3px;
  }

  [data-island='left'] {
    justify-self: start;
  }

  [data-island='center'] {
    justify-self: center;
  }

  [data-island='right'] {
    justify-self: end;
  }

  .logo {
    color: var(--axi-accent);
    font-weight: 800;
    font-size: 13px;
    letter-spacing: 0.04em;
  }

  .lam {
    display: inline-block;
    background: var(--axi-focused);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    font-size: 15px;
  }

  .sb-toggle {
    width: 26px;
    padding: 0;
    justify-content: center;
    color: var(--axi-text-dim);
  }

  .sb-toggle:hover,
  .sb-toggle[aria-pressed='true'] {
    color: var(--axi-text);
  }

  /* Wrapper only carries data attributes; the chips lay out directly in the island. */
  .slot-item {
    display: contents;
  }
</style>
