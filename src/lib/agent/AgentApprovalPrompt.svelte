<script lang="ts">
  import { Check, ShieldAlert, X } from "lucide-svelte";
  import type {
    CodexApprovalDecision,
    CodexApprovalRequest,
  } from "./codexAppServerProtocol";

  export let sessionId = "";
  export let approvals: CodexApprovalRequest[] = [];
  export let onResolve: (
    sessionId: string,
    requestId: string,
    decision: CodexApprovalDecision,
  ) => void | Promise<void> = () => {};

  $: approval = approvals[0] ?? null;
  $: overflowCount = Math.max(0, approvals.length - 1);

  function resolve(decision: CodexApprovalDecision) {
    if (!approval || !sessionId) {
      return;
    }

    void onResolve(sessionId, approval.requestId, decision);
  }
</script>

{#if approval}
  <section class="agent-approval-prompt" aria-label="Codex approval request">
    <div class="agent-approval-icon">
      <ShieldAlert size={16} />
    </div>
    <div class="agent-approval-copy">
      <header>
        <span>{approval.title}</span>
        {#if overflowCount > 0}
          <small>+{overflowCount}</small>
        {/if}
      </header>
      <strong title={approval.subject}>{approval.subject}</strong>
      {#if approval.details.length > 0}
        <div class="agent-approval-details">
          {#each approval.details as detail}
            <small title={detail}>{detail}</small>
          {/each}
        </div>
      {/if}
    </div>
    <div class="agent-approval-actions">
      <button type="button" class="agent-approval-button primary" onclick={() => resolve("approve")}>
        <Check size={14} />
        <span>Allow once</span>
      </button>
      {#if approval.canApproveForSession}
        <button type="button" class="agent-approval-button" onclick={() => resolve("approveForSession")}>
          <Check size={14} />
          <span>Allow session</span>
        </button>
      {/if}
      <button type="button" class="agent-approval-button danger" onclick={() => resolve("deny")}>
        <X size={14} />
        <span>Deny</span>
      </button>
    </div>
  </section>
{/if}
