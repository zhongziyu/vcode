<script lang="ts">
  import { Check, Clipboard } from "lucide-svelte";
  import { onDestroy } from "svelte";
  import {
    parseAgentMessageContent,
    type AgentInlineSegment,
    type AgentMessageBlock,
  } from "./agentMessageContent";

  export let text = "";

  let blocks: AgentMessageBlock[] = [];
  let copiedBlockId = "";
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

  $: blocks = parseAgentMessageContent(text);

  onDestroy(() => {
    if (copyResetTimer) {
      clearTimeout(copyResetTimer);
    }
  });

  async function copyCode(block: Extract<AgentMessageBlock, { kind: "code" }>) {
    const copied = await writeClipboard(block.code);
    if (!copied) {
      return;
    }

    copiedBlockId = block.blockId;
    if (copyResetTimer) {
      clearTimeout(copyResetTimer);
    }
    copyResetTimer = setTimeout(() => {
      copiedBlockId = "";
      copyResetTimer = null;
    }, 1400);
  }

  async function writeClipboard(value: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {
      // Fall through to the textarea copy fallback.
    }

    return fallbackCopy(value);
  }

  function fallbackCopy(value: string) {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";
    document.body.appendChild(textarea);
    textarea.select();

    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }

  function languageLabel(language: string) {
    return language || "text";
  }

  function textParts(segment: AgentInlineSegment) {
    return segment.text.split("\n");
  }
</script>

<div class="agent-message-content">
  {#each blocks as block (block.blockId)}
    {#if block.kind === "paragraph"}
      <p class="agent-message-paragraph">
        {#each block.segments as segment}
          {#if segment.kind === "code"}
            <code class="agent-inline-code">{segment.text}</code>
          {:else}
            {#each textParts(segment) as part, index}
              {#if index > 0}<br />{/if}{part}
            {/each}
          {/if}
        {/each}
      </p>
    {:else if block.kind === "list"}
      {#if block.ordered}
        <ol class="agent-message-list">
          {#each block.items as item}
            <li>
              {#each item as segment}
                {#if segment.kind === "code"}
                  <code class="agent-inline-code">{segment.text}</code>
                {:else}
                  {#each textParts(segment) as part, index}
                    {#if index > 0}<br />{/if}{part}
                  {/each}
                {/if}
              {/each}
            </li>
          {/each}
        </ol>
      {:else}
        <ul class="agent-message-list">
          {#each block.items as item}
            <li>
              {#each item as segment}
                {#if segment.kind === "code"}
                  <code class="agent-inline-code">{segment.text}</code>
                {:else}
                  {#each textParts(segment) as part, index}
                    {#if index > 0}<br />{/if}{part}
                  {/each}
                {/if}
              {/each}
            </li>
          {/each}
        </ul>
      {/if}
    {:else}
      <figure class="agent-code-block">
        <figcaption>
          <span>{languageLabel(block.language)}</span>
          <button
            class="agent-code-copy-button"
            type="button"
            title="Copy code"
            onclick={() => void copyCode(block)}
          >
            {#if copiedBlockId === block.blockId}
              <Check size={14} />
            {:else}
              <Clipboard size={14} />
            {/if}
          </button>
        </figcaption>
        <pre><code>{block.code}</code></pre>
      </figure>
    {/if}
  {/each}
</div>
