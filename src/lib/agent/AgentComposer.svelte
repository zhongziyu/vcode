<script lang="ts">
  import { ArrowUp, Check, ChevronDown, Hand } from "lucide-svelte";
  import type {
    CodexApprovalProfile,
    CodexReasoningEffort,
    CodexThreadRuntimeSettings,
    CodexThreadStartSettings,
  } from "./codexAppServerProtocol";

  type ComposerMenu = "" | "approval" | "model";

  export let value = "";
  export let disabled = true;
  export let approvalProfile: CodexApprovalProfile = "approve";
  export let reasoningEffort: CodexReasoningEffort = "high";
  export let model = "gpt-5.5";
  export let requestedSettings: CodexThreadStartSettings | null = null;
  export let effectiveSettings: CodexThreadRuntimeSettings | null = null;
  export let onChange: (value: string) => void = () => {};
  export let onSubmit: () => void | Promise<void> = () => {};
  export let onApprovalProfileChange: (profile: CodexApprovalProfile) => void = () => {};
  export let onReasoningEffortChange: (effort: CodexReasoningEffort) => void = () => {};
  export let onModelChange: (model: string) => void = () => {};

  const approvalProfiles: {
    value: CodexApprovalProfile;
    label: string;
    detail: string;
  }[] = [
    {
      value: "ask",
      label: "Ask for approval",
      detail: "Ask before broader edits and sensitive actions",
    },
    {
      value: "approve",
      label: "Approve for me",
      detail: "Let Codex auto-review approval requests",
    },
    {
      value: "full",
      label: "Full access",
      detail: "Run with unrestricted sandbox access",
    },
  ];

  const reasoningOptions: {
    value: CodexReasoningEffort;
    label: string;
  }[] = [
    { value: "low", label: "Light" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
    { value: "ultra", label: "Extra High" },
  ];

  const modelOptions = [
    { value: "", label: "Default", shortLabel: "Auto" },
    { value: "gpt-5.5", label: "GPT-5.5", shortLabel: "5.5" },
  ];

  let openMenu: ComposerMenu = "";

  $: approvalLabel = approvalProfileLabel(approvalProfile);
  $: reasoningLabel = reasoningEffortLabel(reasoningEffort);
  $: modelLabel = modelDisplayLabel(model);
  $: modelShortLabel = modelDisplayShortLabel(model);
  $: settingsTitle = effectiveSettings
    ? effectiveSettingsTitle(effectiveSettings)
    : requestedSettingsTitle(requestedSettings);

  async function submit() {
    if (disabled || !value.trim()) {
      return;
    }

    await onSubmit();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) {
      return;
    }

    event.preventDefault();
    void submit();
  }

  function toggleMenu(menu: ComposerMenu) {
    openMenu = openMenu === menu ? "" : menu;
  }

  function handleWindowClick(event: MouseEvent) {
    if (!openMenu || !(event.target instanceof Element)) {
      return;
    }

    if (event.target.closest(".agent-composer-menu-root")) {
      return;
    }

    openMenu = "";
  }

  function chooseApproval(profile: CodexApprovalProfile) {
    onApprovalProfileChange(profile);
    openMenu = "";
  }

  function chooseReasoning(effort: CodexReasoningEffort) {
    onReasoningEffortChange(effort);
  }

  function chooseModel(nextModel: string) {
    onModelChange(nextModel);
    openMenu = "";
  }

  function approvalProfileLabel(profile: CodexApprovalProfile) {
    return approvalProfiles.find((entry) => entry.value === profile)?.label ?? profile;
  }

  function reasoningEffortLabel(effort: CodexReasoningEffort) {
    return reasoningOptions.find((entry) => entry.value === effort)?.label ?? effort;
  }

  function modelDisplayLabel(value: string) {
    return modelOptions.find((entry) => entry.value === value)?.label
      ?? (value || "Default");
  }

  function modelDisplayShortLabel(value: string) {
    return modelOptions.find((entry) => entry.value === value)?.shortLabel
      ?? (value ? value.replace(/^gpt-/, "").toUpperCase() : "Auto");
  }

  function requestedSettingsTitle(settings: CodexThreadStartSettings | null) {
    if (!settings) {
      return "New Codex chats use workspace-write with network enabled";
    }

    return [
      `Profile: ${approvalProfileLabel(settings.approvalProfile)}`,
      `Approval policy: ${settings.approvalPolicy}`,
      `Reviewer: ${settings.approvalsReviewer}`,
      `Model: ${modelDisplayLabel(settings.model)}`,
      `Reasoning: ${reasoningEffortLabel(settings.reasoningEffort)}`,
      `Sandbox: ${settings.sandbox}`,
      `Network: ${settings.networkAccess ? "on" : "off"}`,
      `Persistent history: ${settings.ephemeral ? "off" : "on"}`,
    ].join("\n");
  }

  function effectiveSettingsTitle(settings: CodexThreadRuntimeSettings) {
    return [
      `Model: ${settings.model || "unknown"}`,
      `Provider: ${settings.modelProvider || "unknown"}`,
      `Reasoning: ${settings.reasoningEffort || "unknown"}`,
      `Approval policy: ${settings.approvalPolicy || "unknown"}`,
      `Reviewer: ${settings.approvalsReviewer || "unknown"}`,
      `Sandbox: ${settings.sandbox || "unknown"}`,
      `Network: ${settings.networkAccess === null ? "unknown" : settings.networkAccess ? "on" : "off"}`,
    ].join("\n");
  }
</script>

<svelte:window onclick={handleWindowClick} />

<form
  class="agent-composer"
  onsubmit={(event) => {
    event.preventDefault();
    void submit();
  }}
>
  <div class="agent-composer-shell">
    <textarea
      value={value}
      placeholder="Ask Codex"
      rows="2"
      disabled={disabled}
      oninput={(event) => onChange(event.currentTarget.value)}
      onkeydown={handleKeydown}
    ></textarea>

    <div class="agent-composer-footer">
      <div class="agent-composer-footer-left">
        <div class="agent-composer-menu-root">
          <button
            class="agent-compose-control"
            type="button"
            title={settingsTitle}
            aria-expanded={openMenu === "approval"}
            onclick={() => toggleMenu("approval")}
          >
            <Hand size={16} />
            <span>{approvalLabel}</span>
            <ChevronDown size={14} />
          </button>

          {#if openMenu === "approval"}
            <div class="agent-composer-menu agent-approval-menu" role="menu" aria-label="Codex approval">
              {#each approvalProfiles as profile}
                <button
                  class="agent-composer-menu-item"
                  class:selected={profile.value === approvalProfile}
                  type="button"
                  role="menuitemradio"
                  aria-checked={profile.value === approvalProfile}
                  onclick={() => chooseApproval(profile.value)}
                >
                  <span>
                    <strong>{profile.label}</strong>
                    <small>{profile.detail}</small>
                  </span>
                  {#if profile.value === approvalProfile}
                    <Check size={16} />
                  {/if}
                </button>
              {/each}
            </div>
          {/if}
        </div>
      </div>

      <div class="agent-composer-footer-right">
        <div class="agent-composer-menu-root">
          <button
            class="agent-model-chip"
            type="button"
            title={settingsTitle}
            aria-expanded={openMenu === "model"}
            onclick={() => toggleMenu("model")}
          >
            <span>{modelShortLabel}</span>
            <small>{reasoningLabel}</small>
            <ChevronDown size={14} />
          </button>

          {#if openMenu === "model"}
            <div class="agent-composer-menu agent-model-menu" role="menu" aria-label="Codex model and reasoning">
              <div class="agent-composer-menu-heading">Reasoning</div>
              {#each reasoningOptions as option}
                <button
                  class="agent-composer-menu-item compact"
                  class:selected={option.value === reasoningEffort}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.value === reasoningEffort}
                  onclick={() => chooseReasoning(option.value)}
                >
                  <span><strong>{option.label}</strong></span>
                  {#if option.value === reasoningEffort}
                    <Check size={16} />
                  {/if}
                </button>
              {/each}

              <div class="agent-composer-menu-separator"></div>
              <div class="agent-composer-menu-heading">Model</div>
              {#each modelOptions as option}
                <button
                  class="agent-composer-menu-item compact"
                  class:selected={option.value === model}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.value === model}
                  onclick={() => chooseModel(option.value)}
                >
                  <span><strong>{option.label}</strong></span>
                  {#if option.value === model}
                    <Check size={16} />
                  {/if}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <button
          class="agent-send-button"
          type="submit"
          title="Send"
          disabled={disabled || !value.trim()}
        >
          <ArrowUp size={19} />
        </button>
      </div>
    </div>
  </div>
</form>
