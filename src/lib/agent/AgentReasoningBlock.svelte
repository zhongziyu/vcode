<script lang="ts">
  import { onDestroy } from "svelte";
  import { ChevronDown, ChevronRight, LoaderCircle } from "lucide-svelte";
  import AgentChangeGroup from "./AgentChangeGroup.svelte";
  import AgentMessageContent from "./AgentMessageContent.svelte";
  import AgentToolMessage from "./AgentToolMessage.svelte";
  import type { AgentTranscriptActivityBlock } from "./agentTranscriptBlocks";
  import type { AgentReasoningBlock as ReasoningBlock } from "./agentWorkspaceModel";

  export let block: ReasoningBlock;
  export let turnStartedAt: number | null = block.startedAt ?? null;
  export let turnEndedAt: number | null = block.endedAt ?? null;
  export let turnError = block.error ?? "";
  export let turnRunning = block.status === "running";
  export let onOpenFileLink: (path: string) => void | Promise<void> = () => {};
  export let activities: AgentTranscriptActivityBlock[] = [];

  let expanded = false;
  let now = Date.now();
  const timer = setInterval(() => {
    if (turnRunning && turnStartedAt) {
      now = Date.now();
    }
  }, 1000);
  onDestroy(() => clearInterval(timer));

  $: elapsedMs = Math.max(
    0,
    (turnEndedAt ?? (turnRunning ? now : block.endedAt ?? now))
      - (turnStartedAt ?? block.startedAt ?? now),
  );
  $: elapsedLabel = formatDuration(elapsedMs);
  $: statusLabel = `Worked for ${elapsedLabel}`;

  function formatDuration(durationMs: number) {
    const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
    const seconds = totalSeconds % 60;
    const totalMinutes = Math.floor(totalSeconds / 60);
    const minutes = totalMinutes % 60;
    const hours = Math.floor(totalMinutes / 60);
    if (hours > 0) {
      return `${hours}h ${minutes}m ${seconds}s`;
    }
    if (minutes > 0) {
      return `${minutes}m ${seconds}s`;
    }
    return `${seconds}s`;
  }

  function toggle() {
    expanded = !expanded;
  }
</script>

<section
  class="agent-reasoning-block"
  class:running={turnRunning}
  class:failed={block.status === "failed"}
  class:expanded
>
  <button
    class="agent-reasoning-trigger"
    type="button"
    aria-expanded={expanded}
    onclick={toggle}
  >
    <span>{statusLabel}</span>
    {#if expanded}
      <ChevronDown size={14} />
    {:else}
      <ChevronRight size={14} />
    {/if}
    {#if block.status === "failed" && (turnError || block.error)}
      <small class="agent-reasoning-error-label">failed</small>
    {:else if block.status === "stopped"}
      <small class="agent-reasoning-error-label">stopped</small>
    {/if}
    {#if turnRunning}
      <LoaderCircle class="agent-reasoning-spinner" size={14} />
    {/if}
  </button>

  {#if expanded && (block.text || turnError || block.error || activities.length > 0)}
    <div class="agent-reasoning-body">
      {#if turnError || block.error}
        <div class="agent-reasoning-error">{turnError || block.error}</div>
      {/if}
      {#if block.text}
        <AgentMessageContent text={block.text} onOpenFileLink={onOpenFileLink} />
      {/if}
      {#each activities as activity (activity.blockId)}
        {#if activity.kind === "changeGroup"}
          <AgentChangeGroup
            tools={activity.tools}
            status={activity.status}
            onOpenFileLink={onOpenFileLink}
          />
        {:else}
          <AgentToolMessage
            tool={activity.tool}
            status={activity.status}
            onOpenFileLink={onOpenFileLink}
          />
        {/if}
      {/each}
    </div>
  {/if}
</section>
