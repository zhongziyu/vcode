<script lang="ts">
  import type { AgentInlineSegment } from "./agentMessageContent";

  export let segments: AgentInlineSegment[] = [];

  function textParts(segment: AgentInlineSegment) {
    return segment.text.split("\n");
  }
</script>

{#each segments as segment}
  {#if segment.kind === "code"}
    <code class="agent-inline-code">{segment.text}</code>
  {:else if segment.kind === "strong"}
    <strong class="agent-inline-strong">{segment.text}</strong>
  {:else if segment.kind === "emphasis"}
    <em class="agent-inline-emphasis">{segment.text}</em>
  {:else if segment.kind === "link"}
    <a class="agent-inline-link" href={segment.href} target="_blank" rel="noreferrer">{segment.text}</a>
  {:else}
    {#each textParts(segment) as part, index}
      {#if index > 0}<br />{/if}{part}
    {/each}
  {/if}
{/each}
