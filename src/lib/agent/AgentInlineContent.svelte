<script lang="ts">
  import type { AgentInlineSegment } from "./agentMessageContent";

  export let segments: AgentInlineSegment[] = [];
  export let onOpenFileLink: (path: string) => void | Promise<void> = () => {};

  function textParts(segment: AgentInlineSegment) {
    return segment.text.split("\n");
  }

  function openFileLink(path: string) {
    void onOpenFileLink(path);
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
  {:else if segment.kind === "fileLink"}
    <button
      class="agent-inline-link agent-file-link"
      type="button"
      title={segment.path}
      onclick={() => {
        openFileLink(segment.path);
      }}
    >
      {segment.text}
    </button>
  {:else}
    {#each textParts(segment) as part, index}
      {#if index > 0}<br />{/if}{part}
    {/each}
  {/if}
{/each}
