<script lang="ts">
  import { AlertCircle, CheckCircle2, LoaderCircle, MessageSquare } from "lucide-svelte";
  import type { AgentDiscoveryState, AgentWorkspaceSession } from "./agentWorkspaceModel";

  export let discovery: AgentDiscoveryState;
  export let session: AgentWorkspaceSession | null = null;

  $: statusIcon = discovery.status;
</script>

<div class="agent-transcript">
  <div class="agent-discovery-row" class:ready={discovery.status === "ready"} class:warning={discovery.status === "unavailable" || discovery.status === "failed"}>
    {#if statusIcon === "detecting"}
      <LoaderCircle class="spin" size={15} />
    {:else if statusIcon === "ready"}
      <CheckCircle2 size={15} />
    {:else if statusIcon === "unavailable" || statusIcon === "failed"}
      <AlertCircle size={15} />
    {:else}
      <MessageSquare size={15} />
    {/if}
    <div>
      <strong>Codex</strong>
      <span>{discovery.message}</span>
    </div>
  </div>

  {#if session}
    <section class="agent-session-summary" aria-label="Active Codex session">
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
    </section>
    <div class="agent-empty-messages">No messages</div>
  {:else}
    <div class="agent-empty-messages">No Codex session</div>
  {/if}
</div>
