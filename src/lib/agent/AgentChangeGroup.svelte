<script lang="ts">
  import { Check, ChevronDown, ChevronRight, Clipboard, Pencil } from "lucide-svelte";
  import { onDestroy } from "svelte";
  import type { AgentChatMessageStatus } from "./agentWorkspaceModel";
  import type { AgentTranscriptTool } from "./agentTranscriptBlocks";

  type ChangeFile = {
    key: string;
    path: string;
    name: string;
    additions: number;
    deletions: number;
    diff: string;
  };

  type DiffLine = {
    id: string;
    kind: "added" | "removed" | "context" | "hunk";
    lineNumber: string;
    text: string;
  };

  export let tools: AgentTranscriptTool[] = [];
  export let status: AgentChatMessageStatus = "complete";
  export let onOpenFileLink: (path: string) => void | Promise<void> = () => {};

  let copied = false;
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  let filesOpen = false;
  let expandedFileKey = "";

  $: files = mergeChangeFiles(tools);
  $: if (files.length > 0 && !files.some((file) => file.key === expandedFileKey)) {
    expandedFileKey = files[0].key;
  }
  $: selectedFile = files.find((file) => file.key === expandedFileKey) ?? null;
  $: totalAdditions = files.reduce((total, file) => total + file.additions, 0);
  $: totalDeletions = files.reduce((total, file) => total + file.deletions, 0);
  $: diffLines = selectedFile ? diffPreviewLines(selectedFile.diff) : [];
  $: groupLabel = files.length === 1 ? "Edited file" : "Edited files";
  $: statusLabel = status === "streaming" ? "running" : status;

  onDestroy(() => {
    if (copyResetTimer) {
      clearTimeout(copyResetTimer);
    }
  });

  async function copyDiff(value: string) {
    if (!value) {
      return;
    }

    const copiedText = await writeClipboard(value);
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
      // Fall back to the textarea copy path for older WebView clipboard contexts.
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

  function mergeChangeFiles(value: AgentTranscriptTool[]): ChangeFile[] {
    const filesByPath = new Map<string, ChangeFile>();
    for (const tool of value) {
      for (const change of tool.changes ?? []) {
        const path = change.path || "Unknown file";
        const existing = filesByPath.get(path);
        if (existing) {
          existing.additions += change.additions;
          existing.deletions += change.deletions;
          existing.diff = [existing.diff.trimEnd(), change.diff.trimEnd()]
            .filter(Boolean)
            .join("\n");
          continue;
        }

        filesByPath.set(path, {
          key: path,
          path,
          name: fileName(path),
          additions: change.additions,
          deletions: change.deletions,
          diff: change.diff,
        });
      }
    }

    return Array.from(filesByPath.values());
  }

  function fileName(path: string) {
    return path.split("/").filter(Boolean).at(-1) || path;
  }

  function isOpenableFilePath(path: string) {
    return Boolean(path && path !== "Unknown file");
  }

  function openFileLink(path: string, event: MouseEvent) {
    event.stopPropagation();
    if (!isOpenableFilePath(path)) {
      return;
    }

    void onOpenFileLink(path);
  }

  function toggleFile(file: ChangeFile) {
    expandedFileKey = expandedFileKey === file.key ? "" : file.key;
  }

  function handleEntryKeydown(file: ChangeFile, event: KeyboardEvent) {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    toggleFile(file);
  }

  function diffPreviewLines(diff: string): DiffLine[] {
    const lines: DiffLine[] = [];
    let oldLine = 0;
    let newLine = 0;

    for (const rawLine of diff.split("\n")) {
      if (!rawLine) {
        continue;
      }

      if (
        rawLine.startsWith("diff ")
        || rawLine.startsWith("index ")
        || rawLine.startsWith("---")
        || rawLine.startsWith("+++")
      ) {
        continue;
      }

      if (rawLine.startsWith("@@")) {
        const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(rawLine);
        if (hunk) {
          oldLine = Number(hunk[1]);
          newLine = Number(hunk[2]);
        }
        lines.push({
          id: `hunk-${lines.length}`,
          kind: "hunk",
          lineNumber: "",
          text: rawLine,
        });
        continue;
      }

      if (rawLine.startsWith("+")) {
        lines.push({
          id: `line-${lines.length}`,
          kind: "added",
          lineNumber: newLine > 0 ? String(newLine) : "",
          text: rawLine.slice(1) || " ",
        });
        newLine += 1;
        continue;
      }

      if (rawLine.startsWith("-")) {
        lines.push({
          id: `line-${lines.length}`,
          kind: "removed",
          lineNumber: oldLine > 0 ? String(oldLine) : "",
          text: rawLine.slice(1) || " ",
        });
        oldLine += 1;
        continue;
      }

      const text = rawLine.startsWith(" ") ? rawLine.slice(1) : rawLine;
      lines.push({
        id: `line-${lines.length}`,
        kind: "context",
        lineNumber: newLine > 0 ? String(newLine) : "",
        text: text || " ",
      });
      oldLine += 1;
      newLine += 1;
    }

    return lines;
  }
</script>

{#if files.length > 0}
  <section
    class="agent-change-group"
    class:running={status === "streaming"}
    class:failed={status === "failed"}
  >
    <button
      class="agent-change-group-trigger"
      type="button"
      onclick={() => {
        filesOpen = !filesOpen;
      }}
    >
      <Pencil size={15} />
      <span>{groupLabel}</span>
      {#if status !== "complete"}
        <small>{statusLabel}</small>
      {/if}
      <span class="agent-change-group-total">
        <span class="agent-change-added">+{totalAdditions}</span>
        <span class="agent-change-removed">-{totalDeletions}</span>
      </span>
      {#if filesOpen}
        <ChevronDown size={14} />
      {:else}
        <ChevronRight size={14} />
      {/if}
    </button>

    {#if filesOpen}
      <div class="agent-change-file-scroll">
        {#each files as file}
          <div
            class="agent-change-entry"
            class:selected={expandedFileKey === file.key}
            title={file.path}
            role="button"
            tabindex="0"
            onclick={() => toggleFile(file)}
            onkeydown={(event) => handleEntryKeydown(file, event)}
          >
            <Pencil size={14} />
            <button
              class="agent-change-entry-link"
              type="button"
              title={isOpenableFilePath(file.path) ? `Open ${file.path}` : file.path}
              disabled={!isOpenableFilePath(file.path)}
              onclick={(event) => openFileLink(file.path, event)}
            >
              {file.name}
            </button>
            <span class="agent-change-entry-stats">
              <span class="agent-change-added">+{file.additions}</span>
              <span class="agent-change-removed">-{file.deletions}</span>
            </span>
          </div>
        {/each}
      </div>
    {/if}

    {#if filesOpen && selectedFile}
      <div class="agent-change-diff-panel">
        <header>
          <span title={selectedFile.path}>{selectedFile.name}</span>
          <small>
            <span class="agent-change-added">+{selectedFile.additions}</span>
            <span class="agent-change-removed">-{selectedFile.deletions}</span>
          </small>
          <button
            class="agent-change-copy-button"
            type="button"
            title="Copy diff"
            disabled={!selectedFile.diff}
            onclick={() => void copyDiff(selectedFile?.diff ?? "")}
          >
            {#if copied}
              <Check size={14} />
            {:else}
              <Clipboard size={14} />
            {/if}
          </button>
        </header>
        <pre class="agent-change-code"><code>{#each diffLines as line (line.id)}<span class={line.kind}><span class="line-number">{line.lineNumber}</span><span class="line-code">{line.text}</span></span>{/each}</code></pre>
      </div>
    {/if}
  </section>
{/if}
