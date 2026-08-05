import {
  codexThreadStartSettingsForProfile,
  DEFAULT_CODEX_APPROVAL_PROFILE,
  DEFAULT_CODEX_MODEL,
  DEFAULT_CODEX_REASONING_EFFORT,
  type CodexApprovalProfile,
  type CodexReasoningEffort,
  type CodexThreadStartSettings,
} from "./codexAppServerProtocol";
import {
  createAgentWorkspaceSession,
  hideAgentWorkspace,
  showAgentWorkspace,
  type AgentConnectionSnapshot,
  type AgentWorkspaceState,
} from "./agentWorkspaceModel";

export type AgentPanelState = {
  approvalProfile: CodexApprovalProfile;
  reasoningEffort: CodexReasoningEffort;
  model: string;
};

export type AgentPanelContext = {
  connection: AgentConnectionSnapshot;
  currentPath: string;
};

export type AgentPanelControllerOptions = {
  getState: () => AgentPanelState;
  setState: (state: AgentPanelState) => void;
  getWorkspace: () => AgentWorkspaceState;
  setWorkspace: (workspace: AgentWorkspaceState) => void;
  getContext: () => AgentPanelContext;
  detectIfNeeded: (force?: boolean) => Promise<boolean>;
  detectAndStartActive: (force?: boolean) => Promise<boolean>;
  ensureSessionStarted: (sessionId: string) => Promise<boolean>;
  startSession: (sessionId: string) => Promise<boolean>;
  refreshSessionDataIfIdle: (sessionId: string) => void;
  setStatus: (message: string) => void;
};

export function createAgentPanelState(): AgentPanelState {
  return {
    approvalProfile: DEFAULT_CODEX_APPROVAL_PROFILE,
    reasoningEffort: DEFAULT_CODEX_REASONING_EFFORT,
    model: DEFAULT_CODEX_MODEL,
  };
}

export function agentPanelThreadSettings(
  state: AgentPanelState,
): CodexThreadStartSettings {
  return codexThreadStartSettingsForProfile(state.approvalProfile, {
    model: state.model,
    reasoningEffort: state.reasoningEffort,
  });
}

export function createAgentPanelController(
  options: AgentPanelControllerOptions,
) {
  let lifecycleGeneration = 0;

  function getState() {
    return options.getState();
  }

  function setState(state: AgentPanelState) {
    options.setState(state);
  }

  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(workspace: AgentWorkspaceState) {
    options.setWorkspace(workspace);
  }

  async function toggle() {
    const workspace = getWorkspace();
    if (workspace.visible) {
      hide();
      return true;
    }

    if (workspace.sessionOrder.length > 0) {
      return showExisting();
    }

    return openAt(options.getContext().currentPath || ".");
  }

  function hide() {
    setWorkspace(hideAgentWorkspace(getWorkspace()));
    options.setStatus("Codex hidden");
  }

  async function openAt(path: string) {
    if (getWorkspace().sessionOrder.length > 0) {
      return showExisting();
    }

    const context = options.getContext();
    if (!context.connection.connectionId) {
      options.setStatus("Not connected");
      return false;
    }

    const generation = lifecycleGeneration;
    const created = createAgentWorkspaceSession(
      getWorkspace(),
      context.connection,
      path || ".",
      agentPanelThreadSettings(getState()),
    );
    setWorkspace(created.state);
    options.setStatus(`Codex session: ${created.session.cwd}`);

    if (!await options.detectIfNeeded()) {
      return false;
    }
    if (!isCurrentSession(
      generation,
      context.connection.connectionId,
      created.session.sessionId,
    )) {
      return false;
    }

    const started = await options.startSession(created.session.sessionId);
    return started && isCurrentSession(
      generation,
      context.connection.connectionId,
      created.session.sessionId,
    );
  }

  async function showExisting() {
    setWorkspace(showAgentWorkspace(getWorkspace()));
    options.setStatus("Codex shown");

    const context = options.getContext();
    const generation = lifecycleGeneration;
    const sessionId = getWorkspace().activeSessionId;
    if (!sessionId) {
      return false;
    }

    const ready = await options.ensureSessionStarted(sessionId);
    if (!isCurrentSession(
      generation,
      context.connection.connectionId,
      sessionId,
    )) {
      return false;
    }
    if (ready) {
      options.refreshSessionDataIfIdle(sessionId);
    }
    return ready;
  }

  function detect(force = false) {
    return options.detectAndStartActive(force);
  }

  function updateApprovalProfile(profile: CodexApprovalProfile) {
    setState({ ...getState(), approvalProfile: profile });
    options.setStatus(`Codex approval: ${profile}`);
  }

  function updateReasoningEffort(effort: CodexReasoningEffort) {
    setState({ ...getState(), reasoningEffort: effort });
    options.setStatus(`Codex reasoning: ${effort}`);
  }

  function updateModel(model: string) {
    setState({ ...getState(), model });
    options.setStatus(`Codex model: ${model || "default"}`);
  }

  function invalidateConnection() {
    lifecycleGeneration += 1;
  }

  function isCurrentSession(
    generation: number,
    connectionId: string,
    sessionId: string,
  ) {
    const session = getWorkspace().sessionsById[sessionId];
    return (
      lifecycleGeneration === generation
      && Boolean(connectionId)
      && options.getContext().connection.connectionId === connectionId
      && session?.connectionId === connectionId
    );
  }

  return {
    toggle,
    hide,
    openAt,
    showExisting,
    detect,
    updateApprovalProfile,
    updateReasoningEffort,
    updateModel,
    invalidateConnection,
  };
}
