<script lang="ts">
  import { Check, Clipboard } from "lucide-svelte";
  import { onDestroy } from "svelte";
  import AgentInlineContent from "./AgentInlineContent.svelte";
  import {
    parseAgentMessageContent,
    type AgentMessageBlock,
  } from "./agentMessageContent";

  export let text = "";
  export let onOpenFileLink: (path: string) => void | Promise<void> = () => {};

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
  function tableAlignClass(value: string | null) {
    return value ? `align-${value}` : "";
  }
</script>

<div class="agent-message-content">
  {#each blocks as block (block.blockId)}
    {#if block.kind === "paragraph"}
      <p class="agent-message-paragraph">
        <AgentInlineContent segments={block.segments} onOpenFileLink={onOpenFileLink} />
      </p>
    {:else if block.kind === "heading"}
      <svelte:element this={`h${block.level}`} class="agent-message-heading">
        <AgentInlineContent segments={block.segments} onOpenFileLink={onOpenFileLink} />
      </svelte:element>
    {:else if block.kind === "quote"}
      <blockquote class="agent-message-quote">
        {#each block.lines as line}
          <p><AgentInlineContent segments={line} onOpenFileLink={onOpenFileLink} /></p>
        {/each}
      </blockquote>
    {:else if block.kind === "list"}
      {#if block.ordered}
        <ol class="agent-message-list">
          {#each block.items as item}
            <li>
              <AgentInlineContent segments={item} onOpenFileLink={onOpenFileLink} />
            </li>
          {/each}
        </ol>
      {:else}
        <ul class="agent-message-list">
          {#each block.items as item}
            <li>
              <AgentInlineContent segments={item} onOpenFileLink={onOpenFileLink} />
            </li>
          {/each}
        </ul>
      {/if}
    {:else if block.kind === "table"}
      <div class="agent-message-table-wrap">
        <table class="agent-message-table">
          <thead>
            <tr>
              {#each block.headers as header, index}
                <th class={tableAlignClass(block.alignments[index])}>
                  <AgentInlineContent segments={header} onOpenFileLink={onOpenFileLink} />
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each block.rows as row}
              <tr>
                {#each row as cell, index}
                  <td class={tableAlignClass(block.alignments[index])}>
                    <AgentInlineContent segments={cell} onOpenFileLink={onOpenFileLink} />
                  </td>
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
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
