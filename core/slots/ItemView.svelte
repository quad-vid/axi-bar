<script lang="ts">
  // Item renderer (PRD §4.2 #4): draws the state of a script/stream item (contract §6.1).
  import { renderIcon } from '../icons/render';
  import type { Readable } from '../sdk/types';
  import { initialView, type ItemView as ItemData } from './output';

  interface Props {
    view: Readable<ItemData>;
    /** Present when the module declares an action for this item; turns the chip into a button. */
    onaction?: () => void;
  }

  const { view, onaction }: Props = $props();

  let current = $state<ItemData>(initialView());
  $effect(() => view.subscribe((value) => (current = value)));

  /** Svelte action: keeps one core icon element in `node`, re-rendered when the params change. */
  function icon(
    node: HTMLElement,
    params: { name: string; level?: number | undefined; charging: boolean },
  ) {
    const draw = (p: typeof params): void => {
      node.replaceChildren(
        renderIcon(p.name, {
          charging: p.charging,
          ...(p.level === undefined ? {} : { level: p.level }),
        }),
      );
    };
    draw(params);
    return { update: draw };
  }

  const label = $derived(current.tooltip ?? current.text);
</script>

{#snippet body()}
  {#if current.icon !== undefined}
    <span
      class="icon"
      use:icon={{ name: current.icon, level: current.level, charging: current.charging }}
    ></span>
  {/if}
  {#if current.text !== ''}<span class="value">{current.text}</span>{/if}
  {#if current.badge > 0}<span class="axi-badge">{current.badge}</span>{/if}
  {#if current.progress !== undefined}
    <span class="axi-meter" aria-hidden="true"
      ><span style:width="{current.progress * 100}%"></span></span
    >
  {/if}
{/snippet}

{#if !current.hidden}
  {#if onaction}
    <button
      type="button"
      class="axi-chip axi-state-{current.state}"
      title={current.tooltip}
      aria-label={label || undefined}
      onclick={() => onaction()}
    >
      {@render body()}
    </button>
  {:else}
    <span
      class="axi-chip axi-state-{current.state}"
      role="group"
      title={current.tooltip}
      aria-label={label || undefined}
    >
      {@render body()}
    </span>
  {/if}
{/if}

<style>
  .icon {
    display: inline-flex;
  }

  .value {
    color: inherit;
  }
</style>
