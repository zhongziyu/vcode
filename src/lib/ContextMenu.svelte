<script lang="ts">
  import type { ContextMenuItem } from "./fileTreeTypes";

  export let x = 0;
  export let y = 0;
  export let items: ContextMenuItem[] = [];
  export let onSelect: (id: string) => void | Promise<void> = () => {};
  export let onContextMenu: (event: MouseEvent) => void = () => {};

  function handleContextMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    onContextMenu(event);
  }
</script>

<div
  class="context-menu"
  style={`left: ${x}px; top: ${y}px;`}
  role="menu"
  tabindex="-1"
  oncontextmenu={handleContextMenu}
  onclick={(event) => event.stopPropagation()}
  onkeydown={(event) => event.stopPropagation()}
>
  {#each items as item}
    {#if item.separatorBefore}
      <div class="context-menu-separator"></div>
    {/if}
    <button
      class="context-menu-item"
      class:danger={item.danger}
      type="button"
      role="menuitem"
      disabled={item.disabled}
      onclick={() => onSelect(item.id)}
    >
      {item.label}
    </button>
  {/each}
</div>
