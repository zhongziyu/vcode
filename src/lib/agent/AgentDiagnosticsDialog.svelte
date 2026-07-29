<script lang="ts">
  import { X } from "lucide-svelte";
  import type { AgentDiscoveryState, AgentWorkspaceSession } from "./agentWorkspaceModel";

  export let session: AgentWorkspaceSession | null = null;
  export let discovery: AgentDiscoveryState | null = null;
  export let onClose: () => void | Promise<void> = () => {};

  function formatThreadActivity(session: AgentWorkspaceSession) {
    const activity = session.protocol.threadActivity;
    if (!activity.activeFlags.length) {
      return activity.type;
    }

    return `${activity.type} (${activity.activeFlags.join(", ")})`;
  }

  function formatTokenUsage(session: AgentWorkspaceSession) {
    const usage = session.protocol.tokenUsage;
    if (!usage) {
      return "No usage";
    }

    const total = usage.totalTokens.toLocaleString();
    const output = usage.outputTokens.toLocaleString();
    const reasoning = usage.reasoningOutputTokens > 0
      ? ` - ${usage.reasoningOutputTokens.toLocaleString()} reasoning`
      : "";
    return `${total} total - ${output} out${reasoning}`;
  }

  function formatThreadSettings(session: AgentWorkspaceSession) {
    const settings = session.protocol.effectiveThreadSettings;
    if (settings) {
      const network = settings.networkAccess === null
        ? "network unknown"
        : `network ${settings.networkAccess ? "on" : "off"}`;
      return [
        settings.model || "model unknown",
        settings.reasoningEffort || "effort unknown",
        settings.sandbox || "sandbox unknown",
        network,
        settings.approvalsReviewer || settings.approvalPolicy || "",
      ].filter(Boolean).join(" - ");
    }

    const requested = session.protocol.requestedThreadSettings;
    return [
      requested.approvalProfile,
      requested.model || "default model",
      requested.reasoningEffort,
      requested.sandbox,
      `network ${requested.networkAccess ? "on" : "off"}`,
      requested.approvalsReviewer,
    ].join(" - ");
  }

  function formatCodexSource(source: string | null | undefined) {
    switch (source) {
      case "path":
        return "PATH";
      case "vscode-server":
        return "VS Code Server extension";
      case "vscode-server-insiders":
        return "VS Code Server Insiders extension";
      default:
        return "Unknown";
    }
  }

  function closeFromBackdrop(event: MouseEvent) {
    if (event.target === event.currentTarget) {
      void onClose();
    }
  }
</script>

{#if session}
  <div class="agent-dialog-backdrop" role="presentation" onclick={closeFromBackdrop}>
    <div class="agent-diagnostics-dialog" role="dialog" aria-modal="true" aria-label="Codex diagnostics" tabindex="-1">
      <header>
        <div>
          <span>Diagnostics</span>
          <small>{session.label}</small>
        </div>
        <button class="agent-icon-button" type="button" title="Close Diagnostics" onclick={onClose}>
          <X size={15} />
        </button>
      </header>

      <div class="agent-diagnostics-content">
        <section class="agent-session-summary" aria-label="Active Codex session diagnostics">
          <div>
            <span>Host</span>
            <strong>{session.hostAlias}</strong>
          </div>
          <div>
            <span>CWD</span>
            <strong title={session.cwd}>{session.cwd}</strong>
          </div>
          <div>
            <span>Status</span>
            <strong>{session.message}</strong>
          </div>
          <div>
            <span>Source</span>
            <strong title={discovery?.source ?? ""}>{formatCodexSource(discovery?.source)}</strong>
          </div>
          <div>
            <span>Binary</span>
            <strong title={discovery?.path ?? ""}>{discovery?.path ?? "Unknown"}</strong>
          </div>
          <div>
            <span>Protocol</span>
            <strong>{session.protocol.message}</strong>
          </div>
          <div>
            <span>Thread</span>
            <strong>{formatThreadActivity(session)}</strong>
          </div>
          <div>
            <span>Tokens</span>
            <strong>{formatTokenUsage(session)}</strong>
          </div>
          <div>
            <span>Settings</span>
            <strong>{formatThreadSettings(session)}</strong>
          </div>
        </section>

        {#if session.protocol.messages.length > 0}
          <section class="agent-protocol-log" aria-label="Codex protocol messages">
            {#each session.protocol.messages as message (message.entryId)}
              <div class="agent-protocol-row" class:outbound={message.direction === "outbound"} class:invalid={message.kind === "invalid"}>
                <span>{message.direction === "outbound" ? ">" : "<"}</span>
                <strong>{message.summary}</strong>
              </div>
            {/each}
          </section>
        {:else}
          <div class="agent-empty-messages">No protocol messages</div>
        {/if}

        {#if session.outputs.length > 0}
          <pre class="agent-raw-output" aria-label="Codex app-server output">{#each session.outputs as output (output.serial)}
<span class:error={output.stream === "stderr"}>{output.data}</span>{/each}</pre>
        {/if}
      </div>
    </div>
  </div>
{/if}
