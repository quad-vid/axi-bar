<script lang="ts">
  // Mount point of a `ui` module plus its error-boundary chip (PRD §4.4 `failed`).
  import { onDestroy, onMount } from 'svelte';
  import { renderIcon } from '../icons/render';
  import type { HostState, ModuleHost } from './host';

  interface Props {
    host: ModuleHost;
    id: string;
  }

  const { host, id }: Props = $props();

  let mountPoint: HTMLElement;
  let state = $state<HostState>({ status: 'loading' });

  $effect(() => host.state.subscribe((value) => (state = value)));
  onMount(() => {
    host.start(mountPoint);
  });
  onDestroy(() => {
    host.destroy();
  });

  /** Red alert glyph (artboard `.chip.failed .alert`). */
  function alertIcon(node: HTMLElement) {
    node.replaceChildren(renderIcon('warning_alert'));
  }
</script>

<span class="axi-host" class:hidden={state.status === 'failed'} bind:this={mountPoint}></span>
{#if state.status === 'failed'}
  <button
    type="button"
    class="axi-chip axi-state-failed failed"
    title={state.tooltip}
    aria-label="{id}: module failed. {state.tooltip ?? ''}"
  >
    <span class="alert" use:alertIcon></span>
    <span class="tip" role="tooltip">{state.tooltip}</span>
  </button>
{/if}

<style>
  /* The module owns its chips; the host wrapper must not alter the island layout. */
  .axi-host {
    display: contents;
  }

  .hidden {
    display: none;
  }

  .failed .alert {
    display: inline-flex;
    color: var(--axi-red);
  }

  .tip {
    position: absolute;
    top: 30px;
    right: 0;
    padding: 6px 10px;
    border-radius: var(--axi-chip-radius);
    background: var(--axi-on-accent);
    border: 1px solid var(--axi-border);
    box-shadow: var(--axi-shadow);
    color: var(--axi-text);
    font-size: 11px;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--axi-ease);
    z-index: 30;
  }

  .failed:hover,
  .failed:focus-visible {
    opacity: 1;
  }

  .failed:hover .tip,
  .failed:focus-visible .tip {
    opacity: 1;
  }
</style>
