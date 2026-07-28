<script lang="ts">
  import { Check, Clipboard, FileDiff, TerminalSquare, Wrench } from "lucide-svelte";
  import { onDestroy } from "svelte";
  import type { AgentChatMessageStatus } from "./agentWorkspaceModel";
  import type { AgentTranscriptTool } from "./agentTranscriptBlocks";

  export let tool: AgentTranscriptTool;
  export let status: AgentChatMessageStatus = "complete";

  let copied = false;
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

  $: bodyLines = bodyText(tool.body).split("\n");
  $: statusLabel = status === "streaming" ? "running" : status;

  onDestroy(() => {
    if (copyResetTimer) {
      clearTimeout(copyResetTimer);
    }
  });

  async function copyBody() {
    const text = bodyText(tool.body);
    if (!text) {
      return;
    }

    const copiedText = await writeClipboard(text);
    if (!copiedText) {
      return;
    }

    copied = true;
    if (copyResetTimer) {
      clearTimeout(copyResetTimer);
    }
    copyResetTimer = setTimeout(() => {
      copied = false;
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

  function bodyText(value: string) {
    return value || "";
  }

  function lineClass(line: string) {
    if (tool.language !== "diff") {
      return "";
    }

    if (line.startsWith("+") && !line.startsWith("+++")) {
      return "added";
    }
    if (line.startsWith("-") && !line.startsWith("---")) {
      return "removed";
    }
    if (line.startsWith("@@")) {
      return "hunk";
    }
    if (line.startsWith("diff ") || line.startsWith("index ") || line.startsWith("---") || line.startsWith("+++")) {
      return "meta";
    }

    return "";
  }
</script>

<section
  class="agent-tool-message"
  class:running={status === "streaming"}
  class:failed={status === "failed"}
  class:complete={status === "complete"}
>
  <header class="agent-tool-header">
    <div class="agent-tool-icon" aria-hidden="true">
      {#if tool.kind === "command"}
        <TerminalSquare size={15} />
      {:else if tool.kind === "fileChange" || tool.kind === "diff"}
        <FileDiff size={15} />
      {:else}
        <Wrench size={15} />
      {/if}
    </div>
    <div class="agent-tool-title">
      <strong>{tool.title}</strong>
      {#if tool.subtitle}
        <small>{tool.subtitle}</small>
      {/if}
    </div>
    <span class="agent-tool-status">{statusLabel}</span>
    <button
      class="agent-tool-copy-button"
      type="button"
      title="Copy output"
      disabled={!tool.body}
      onclick={() => void copyBody()}
    >
      {#if copied}
        <Check size={14} />
      {:else}
        <Clipboard size={14} />
      {/if}
    </button>
  </header>

  {#if tool.body}
    <pre class="agent-tool-body" class:diff={tool.language === "diff"}><code>{#each bodyLines as line}<span class={lineClass(line)}>{line || " "}</span>{/each}</code></pre>
  {/if}
</section>
