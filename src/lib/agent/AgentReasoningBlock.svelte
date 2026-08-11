<script lang="ts">
  import { Brain, ChevronDown, ChevronRight, LoaderCircle } from "lucide-svelte";
  import type { AgentReasoningBlock as ReasoningBlock } from "./agentWorkspaceModel";

  export let block: ReasoningBlock;

  let expanded = block.status === "running";
  $: statusLabel = block.status === "running"
    ? "Thinking"
    : block.status === "stopped"
      ? "Stopped while thinking"
      : block.status === "failed"
        ? "Thinking failed"
        : "Thought process";

  function toggle() {
    expanded = !expanded;
  }
</script>

<section class="agent-reasoning-block" class:running={block.status === "running"} class:failed={block.status === "failed"}>
  <button
    class="agent-reasoning-trigger"
    type="button"
    aria-expanded={expanded}
    onclick={toggle}
  >
    {#if expanded}
      <ChevronDown size={14} />
    {:else}
      <ChevronRight size={14} />
    {/if}
    <Brain size={15} />
    <span>{statusLabel}</span>
    {#if block.status === "running"}
      <LoaderCircle class="agent-reasoning-spinner" size={14} />
    {/if}
  </button>

  {#if expanded && block.text}
    <div class="agent-reasoning-body">{block.text}</div>
  {/if}
</section>
