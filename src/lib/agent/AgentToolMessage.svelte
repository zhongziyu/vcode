<script lang="ts">
  import { Check, ChevronDown, ChevronUp, Clipboard, FileDiff, TerminalSquare, Wrench } from "lucide-svelte";
  import { onDestroy } from "svelte";
  import type { AgentChatMessageStatus } from "./agentWorkspaceModel";
  import type { AgentTranscriptTool } from "./agentTranscriptBlocks";

  type DiffPreviewLine = {
    id: string;
    text: string;
    className: string;
  };

  export let tool: AgentTranscriptTool;
  export let status: AgentChatMessageStatus = "complete";
  export let onOpenFileLink: (path: string) => void | Promise<void> = () => {};

  let copied = false;
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  let reviewOpen = false;
  let showingAllFiles = false;
  let detailsOpen = status === "streaming";
  let previousStatus = status;

  $: bodyLines = bodyText(tool.body).split("\n");
  $: statusLabel = status === "streaming" ? "running" : status;
  $: changes = tool.changes ?? [];
  $: isMergedDiffSummary = tool.kind === "diff" && changes.length > 0;
  $: visibleChanges = showingAllFiles ? changes : changes.slice(0, 3);
  $: hiddenFileCount = Math.max(0, changes.length - 3);
  $: totalAdditions = changes.reduce((total, change) => total + change.additions, 0);
  $: totalDeletions = changes.reduce((total, change) => total + change.deletions, 0);
  $: if (status !== previousStatus) {
    detailsOpen = status === "streaming";
    previousStatus = status;
  }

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

  function fileStatsLabel(additions: number, deletions: number) {
    return `+${additions} -${deletions}`;
  }

  function isOpenableFilePath(path: string) {
    return Boolean(path && path !== "Unknown file");
  }

  function openFileLink(path: string) {
    if (!isOpenableFilePath(path)) {
      return;
    }

    void onOpenFileLink(path);
  }

  function lineClass(line: string) {
    if (tool.language !== "diff") {
      return "";
    }

    return diffLineClass(line);
  }

  function diffLineClass(line: string) {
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

  function changePreviewLines(diff: string): DiffPreviewLine[] {
    const previewLines: DiffPreviewLine[] = [];

    for (const line of diff.split("\n")) {
      if (line.startsWith("+") && !line.startsWith("+++")) {
        previewLines.push({
          id: `line-${previewLines.length}`,
          text: line.slice(1) || " ",
          className: "added",
        });
        continue;
      }

      if (line.startsWith("-") && !line.startsWith("---")) {
        previewLines.push({
          id: `line-${previewLines.length}`,
          text: line.slice(1) || " ",
          className: "removed",
        });
      }
    }

    return previewLines.length > 0
      ? previewLines
      : [{ id: "empty", text: "No textual changes", className: "empty" }];
  }
</script>

{#if isMergedDiffSummary}
  <section
    class="agent-change-summary-card"
    class:running={status === "streaming"}
    class:failed={status === "failed"}
    class:complete={status === "complete"}
  >
    <header class="agent-change-summary-header">
      <div class="agent-change-summary-icon" aria-hidden="true">
        <FileDiff size={18} />
      </div>
      <div class="agent-change-summary-title">
        <strong>{tool.title}</strong>
        <small>
          <span class="agent-change-added">+{totalAdditions}</span>
          <span class="agent-change-removed">-{totalDeletions}</span>
          {#if status !== "complete"}
            <span class="agent-change-state">{statusLabel}</span>
          {/if}
        </small>
      </div>
      <div class="agent-change-summary-actions">
        <button
          class="agent-tool-copy-button"
          type="button"
          title="Copy diff"
          disabled={!tool.body}
          onclick={() => void copyBody()}
        >
          {#if copied}
            <Check size={14} />
          {:else}
            <Clipboard size={14} />
          {/if}
        </button>
        <button
          class="agent-change-review-button"
          type="button"
          disabled={!tool.body}
          onclick={() => {
            reviewOpen = !reviewOpen;
          }}
        >
          Review
        </button>
      </div>
    </header>

    <div class="agent-change-file-list">
      {#each visibleChanges as change}
        <div class="agent-change-file-row">
          <button
            class="agent-change-file-path"
            type="button"
            title={isOpenableFilePath(change.path) ? `Open ${change.path}` : change.path}
            disabled={!isOpenableFilePath(change.path)}
            onclick={() => openFileLink(change.path)}
          >
            {change.path}
          </button>
          <span class="agent-change-file-stats" title={fileStatsLabel(change.additions, change.deletions)}>
            <span class="agent-change-added">+{change.additions}</span>
            <span class="agent-change-removed">-{change.deletions}</span>
          </span>
          {#if change.diff}
            <pre class="agent-change-hover-preview" aria-label={`Changes for ${change.path}`}><code>{#each changePreviewLines(change.diff) as line (line.id)}<span class={line.className}>{line.text}</span>{/each}</code></pre>
          {/if}
        </div>
      {/each}
    </div>

    {#if hiddenFileCount > 0 || showingAllFiles}
      <button
        class="agent-change-more-button"
        type="button"
        onclick={() => {
          showingAllFiles = !showingAllFiles;
        }}
      >
        {#if showingAllFiles}
          Show fewer files <ChevronUp size={14} />
        {:else}
          Show {hiddenFileCount} more file{hiddenFileCount === 1 ? "" : "s"} <ChevronDown size={14} />
        {/if}
      </button>
    {/if}

    {#if reviewOpen && tool.body}
      <pre class="agent-tool-body agent-change-review-body" class:diff={tool.language === "diff"}><code>{#each bodyLines as line}<span class={lineClass(line)}>{line || " "}</span>{/each}</code></pre>
    {/if}
  </section>
{:else}
  <section
    class="agent-tool-message"
    class:context-compaction={tool.kind === "contextCompaction"}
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
      {#if tool.body}
        <button
          class="agent-tool-expand-button"
          type="button"
          title={detailsOpen ? "Collapse output" : "Expand output"}
          aria-label={detailsOpen ? "Collapse output" : "Expand output"}
          aria-expanded={detailsOpen}
          onclick={() => {
            detailsOpen = !detailsOpen;
          }}
        >
          {#if detailsOpen}
            <ChevronDown size={14} />
          {:else}
            <ChevronRight size={14} />
          {/if}
        </button>
      {:else}
        <span></span>
      {/if}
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

    {#if detailsOpen && tool.body}
      <pre class="agent-tool-body" class:diff={tool.language === "diff"}><code>{#each bodyLines as line}<span class={lineClass(line)}>{line || " "}</span>{/each}</code></pre>
    {/if}
  </section>
{/if}
