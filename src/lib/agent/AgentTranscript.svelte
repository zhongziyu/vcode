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
      <div>
        <span>Protocol</span>
        <strong>{session.protocol.message}</strong>
      </div>
    </section>
    {#if session.protocol.chatMessages.length > 0}
      <section class="agent-chat-log" aria-label="Codex conversation">
        {#each session.protocol.chatMessages as message (message.messageId)}
          <article class="agent-chat-message" class:user={message.role === "user"} class:assistant={message.role === "assistant"} class:failed={message.status === "failed"}>
            <header>
              <span>{message.role === "user" ? "You" : message.role === "assistant" ? "Codex" : "System"}</span>
              {#if message.status === "streaming"}
                <small>running</small>
              {:else if message.status === "failed"}
                <small>failed</small>
              {/if}
            </header>
            <p>{message.text}</p>
          </article>
        {/each}
      </section>
    {/if}
    {#if session.protocol.messages.length > 0}
      <section class="agent-protocol-log" aria-label="Codex protocol messages">
        {#each session.protocol.messages as message (message.entryId)}
          <div class="agent-protocol-row" class:outbound={message.direction === "outbound"} class:invalid={message.kind === "invalid"}>
            <span>{message.direction === "outbound" ? ">" : "<"}</span>
            <strong>{message.summary}</strong>
          </div>
        {/each}
      </section>
    {/if}
    {#if session.outputs.length > 0}
      <pre class="agent-raw-output" aria-label="Codex app-server output">{#each session.outputs as output (output.serial)}
<span class:error={output.stream === "stderr"}>{output.data}</span>{/each}</pre>
    {:else}
      <div class="agent-empty-messages">No messages</div>
    {/if}
  {:else}
    <div class="agent-empty-messages">No Codex session</div>
  {/if}
</div>
