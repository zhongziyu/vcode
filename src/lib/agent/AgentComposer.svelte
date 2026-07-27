<script lang="ts">
  import type {
    CodexApprovalProfile,
    CodexThreadRuntimeSettings,
    CodexThreadStartSettings,
  } from "./codexAppServerProtocol";

  export let value = "";
  export let disabled = true;
  export let approvalProfile: CodexApprovalProfile = "approve";
  export let requestedSettings: CodexThreadStartSettings | null = null;
  export let effectiveSettings: CodexThreadRuntimeSettings | null = null;
  export let onChange: (value: string) => void = () => {};
  export let onSubmit: () => void | Promise<void> = () => {};
  export let onApprovalProfileChange: (profile: CodexApprovalProfile) => void = () => {};

  const approvalProfiles: { value: CodexApprovalProfile; label: string }[] = [
    { value: "ask", label: "Ask for approval" },
    { value: "approve", label: "Approve for me" },
    { value: "full", label: "Full access" },
  ];

  $: settingsSummary = effectiveSettings
    ? effectiveSettingsSummary(effectiveSettings)
    : requestedSettingsSummary(requestedSettings);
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

  function handleApprovalProfileChange(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const profile = select.value as CodexApprovalProfile;
    if (profile === approvalProfile) {
      return;
    }

    onApprovalProfileChange(profile);
  }

  function profileLabel(profile: CodexApprovalProfile) {
    return approvalProfiles.find((entry) => entry.value === profile)?.label ?? profile;
  }

  function requestedSettingsSummary(settings: CodexThreadStartSettings | null) {
    if (!settings) {
      return "Next: workspace-write";
    }

    return `Next: ${profileLabel(settings.approvalProfile)} · ${settings.sandbox} · network ${settings.networkAccess ? "on" : "off"}`;
  }

  function requestedSettingsTitle(settings: CodexThreadStartSettings | null) {
    if (!settings) {
      return "New Codex chats use workspace-write with network enabled";
    }

    return [
      `Profile: ${profileLabel(settings.approvalProfile)}`,
      `Approval policy: ${settings.approvalPolicy}`,
      `Reviewer: ${settings.approvalsReviewer}`,
      `Sandbox: ${settings.sandbox}`,
      `Network: ${settings.networkAccess ? "on" : "off"}`,
      `Persistent history: ${settings.ephemeral ? "off" : "on"}`,
    ].join("\n");
  }

  function effectiveSettingsSummary(settings: CodexThreadRuntimeSettings) {
    const model = settings.model || "model";
    const effort = settings.reasoningEffort || "effort";
    const network = settings.networkAccess === null ? "network ?" : `network ${settings.networkAccess ? "on" : "off"}`;
    return `${model} · ${effort} · ${settings.sandbox || "sandbox"} · ${network}`;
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

<form
  class="agent-composer"
  onsubmit={(event) => {
    event.preventDefault();
    void submit();
  }}
>
  <div class="agent-composer-toolbar">
    <label class="agent-approval-select">
      <span>Approval</span>
      <select value={approvalProfile} onchange={handleApprovalProfileChange}>
        {#each approvalProfiles as profile}
          <option value={profile.value}>{profile.label}</option>
        {/each}
      </select>
    </label>
    <span class="agent-settings-pill" title={settingsTitle}>{settingsSummary}</span>
  </div>
  <textarea
    value={value}
    placeholder="Codex prompt"
    rows="3"
    disabled={disabled}
    oninput={(event) => onChange(event.currentTarget.value)}
    onkeydown={handleKeydown}
  ></textarea>
  <button type="submit" disabled={disabled || !value.trim()}>Send</button>
</form>
