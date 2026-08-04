import type {
  AgentExit,
  AgentOutput,
  AgentOutputDrain,
  AgentStarted,
  RemoteCodexDetection,
} from "../api/api";
import {
  agentWorkspaceSessionIdForBackend,
  appendAgentSessionOutput,
  beginAgentDiscovery,
  beginAgentSessionStart,
  resetAgentWorkspace,
  resolveAgentDiscoveryFailure,
  resolveAgentDiscoverySuccess,
  resolveAgentSessionExit,
  resolveAgentSessionStarted,
  resolveAgentSessionStartFailure,
  shouldDetectAgentProvider,
  type AgentConnectionSnapshot,
  type AgentWorkspaceState,
} from "./agentWorkspaceModel";

export type AgentProcessControllerOptions = {
  getWorkspace: () => AgentWorkspaceState;
  setWorkspace: (workspace: AgentWorkspaceState) => void;
  getConnection: () => AgentConnectionSnapshot;
  detectRemoteCodex: (connectionId: string) => Promise<RemoteCodexDetection>;
  startAgentSession: (
    connectionId: string,
    cwd: string,
    onOutput: (output: AgentOutput) => void,
  ) => Promise<AgentStarted>;
  drainAgentOutput: (agentId: string, afterSerial: number) => Promise<AgentOutputDrain>;
  onSessionStarted: (sessionId: string, backendAgentId: string) => Promise<boolean>;
  onOutputApplied: (sessionId: string, previousCompletedTurnCount: number) => void;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
};

export function createAgentProcessController(
  options: AgentProcessControllerOptions,
) {
  let lifecycleGeneration = 0;
  let nextStartRequestId = 1;
  const startRequests = new Map<string, number>();
  const activeDrains = new Map<string, Promise<boolean>>();
  const recoveringAgentIds = new Set<string>();
  const pendingOutputs = new Map<string, AgentOutput[]>();
  const exitingAgentIds = new Set<string>();

  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(workspace: AgentWorkspaceState) {
    options.setWorkspace(workspace);
  }

  async function detectIfNeeded(force = false) {
    const connection = options.getConnection();
    if (!connection.connectionId) {
      options.setStatus("Not connected");
      return false;
    }

    const workspace = getWorkspace();
    if (!force && !shouldDetectAgentProvider(workspace, connection)) {
      return workspace.discovery.status === "ready";
    }

    const generation = lifecycleGeneration;
    const discovery = beginAgentDiscovery(workspace, connection);
    setWorkspace(discovery.state);
    options.setStatus("Detecting remote Codex");

    try {
      const detection = await options.detectRemoteCodex(discovery.request.connectionId);
      if (generation !== lifecycleGeneration) {
        return false;
      }
      setWorkspace(resolveAgentDiscoverySuccess(
        getWorkspace(),
        discovery.request,
        detection,
      ));
      const current = getWorkspace().discovery;
      options.setStatus(current.message);
      return (
        current.status === "ready"
        && current.requestId === discovery.request.requestId
        && current.connectionId === discovery.request.connectionId
      );
    } catch (error) {
      if (generation !== lifecycleGeneration) {
        return false;
      }
      setWorkspace(resolveAgentDiscoveryFailure(
        getWorkspace(),
        discovery.request,
        options.errorMessage(error),
      ));
      options.setStatus(getWorkspace().discovery.message);
      return false;
    }
  }

  async function detectAndStartActive(force = false) {
    const ready = await detectIfNeeded(force);
    const activeSessionId = getWorkspace().activeSessionId;
    if (ready && activeSessionId) {
      await ensureSessionStarted(activeSessionId);
    }
    return ready;
  }

  async function ensureSessionStarted(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session) {
      return false;
    }
    if (!isSessionOnCurrentConnection(session.connectionId)) {
      options.setStatus("Codex session belongs to another connection");
      return false;
    }
    if (session.status === "starting" || session.status === "running") {
      return true;
    }
    if (!await detectIfNeeded()) {
      return false;
    }
    return startSession(sessionId);
  }

  async function startSession(sessionId: string) {
    const session = getWorkspace().sessionsById[sessionId];
    if (!session) {
      return false;
    }
    if (!isSessionOnCurrentConnection(session.connectionId)) {
      options.setStatus("Codex session belongs to another connection");
      return false;
    }
    if (session.status === "starting" || session.status === "running") {
      options.setStatus(session.message);
      return true;
    }

    const requestId = nextStartRequestId;
    nextStartRequestId += 1;
    const generation = lifecycleGeneration;
    const connectionId = session.connectionId;
    startRequests.set(sessionId, requestId);
    setWorkspace(beginAgentSessionStart(getWorkspace(), sessionId));
    options.setStatus("Starting Codex app-server");

    try {
      const started = await options.startAgentSession(
        connectionId,
        session.cwd,
        handleOutput,
      );
      if (!isCurrentStart(sessionId, requestId, generation, connectionId)) {
        return false;
      }
      if (
        started.snapshot.agentId !== started.agentId
        || started.snapshot.connectionId !== connectionId
      ) {
        throw new Error("Codex process did not match the current session");
      }

      setWorkspace(resolveAgentSessionStarted(
        getWorkspace(),
        sessionId,
        started.snapshot,
      ));
      await drainOutput(started.agentId);
      if (!isCurrentBackend(sessionId, started.agentId, connectionId)) {
        return false;
      }

      const bootstrapped = await options.onSessionStarted(sessionId, started.agentId);
      if (!isCurrentBackend(sessionId, started.agentId, connectionId)) {
        return false;
      }
      const current = getWorkspace().sessionsById[sessionId];
      options.setStatus(
        current?.protocol.message
          ?? (bootstrapped ? "Starting Codex thread" : started.snapshot.message),
      );
      return true;
    } catch (error) {
      if (!isCurrentStart(sessionId, requestId, generation, connectionId)) {
        return false;
      }
      const message = options.errorMessage(error);
      setWorkspace(resolveAgentSessionStartFailure(getWorkspace(), sessionId, message));
      options.setStatus(message);
      return false;
    } finally {
      if (startRequests.get(sessionId) === requestId) {
        startRequests.delete(sessionId);
      }
    }
  }

  async function handleExit(exit: AgentExit) {
    const sessionId = agentWorkspaceSessionIdForBackend(getWorkspace(), exit.agentId);
    if (!sessionId) {
      return false;
    }

    exitingAgentIds.add(exit.agentId);
    try {
      await drainOutput(exit.agentId);
      if (agentWorkspaceSessionIdForBackend(getWorkspace(), exit.agentId) !== sessionId) {
        return false;
      }
      setWorkspace(resolveAgentSessionExit(getWorkspace(), exit));
      options.setStatus(exit.message);
      return true;
    } finally {
      exitingAgentIds.delete(exit.agentId);
    }
  }

  function drainOutput(agentId: string) {
    const active = activeDrains.get(agentId);
    if (active) {
      return active;
    }

    const draining = runOutputDrain(agentId).finally(() => {
      if (activeDrains.get(agentId) === draining) {
        activeDrains.delete(agentId);
      }
    });
    activeDrains.set(agentId, draining);
    return draining;
  }

  async function runOutputDrain(agentId: string) {
    const sessionId = agentWorkspaceSessionIdForBackend(getWorkspace(), agentId);
    if (!sessionId) {
      return false;
    }
    const afterSerial = getWorkspace().sessionsById[sessionId]?.lastOutputSerial ?? 0;
    recoveringAgentIds.add(agentId);
    pendingOutputs.set(agentId, []);

    try {
      const drain = await options.drainAgentOutput(agentId, afterSerial);
      if (drain.agentId !== agentId) {
        flushPendingOutputs(agentId);
        return false;
      }
      flushPendingOutputs(agentId, drain.outputs);
      return true;
    } catch {
      flushPendingOutputs(agentId);
      // Channel delivery is primary; drain only recovers startup or missed output.
      return false;
    }
  }

  function handleOutput(output: AgentOutput) {
    if (recoveringAgentIds.has(output.agentId)) {
      pendingOutputs.get(output.agentId)?.push(output);
      return true;
    }
    return applyOutput(output);
  }

  function applyOutput(output: AgentOutput) {
    const workspace = getWorkspace();
    const sessionId = agentWorkspaceSessionIdForBackend(workspace, output.agentId);
    if (!sessionId) {
      return false;
    }
    const session = workspace.sessionsById[sessionId];
    const previousCompletedTurnCount = session?.protocol.completedTurnCount ?? 0;
    if (
      !session
      || session.status !== "running"
      || output.serial <= session.lastOutputSerial
    ) {
      return false;
    }

    setWorkspace(appendAgentSessionOutput(workspace, output));
    options.onOutputApplied(sessionId, previousCompletedTurnCount);
    return true;
  }

  function resetWorkspace() {
    lifecycleGeneration += 1;
    startRequests.clear();
    activeDrains.clear();
    recoveringAgentIds.clear();
    pendingOutputs.clear();
    exitingAgentIds.clear();
    setWorkspace(resetAgentWorkspace(getWorkspace()));
  }

  function flushPendingOutputs(agentId: string, drained: AgentOutput[] = []) {
    const pending = pendingOutputs.get(agentId) ?? [];
    pendingOutputs.delete(agentId);
    recoveringAgentIds.delete(agentId);

    const outputs = [...drained, ...pending]
      .filter((output) => output.agentId === agentId)
      .sort((left, right) => left.serial - right.serial);
    for (const output of outputs) {
      applyOutput(output);
    }
  }

  function isCurrentStart(
    sessionId: string,
    requestId: number,
    generation: number,
    connectionId: string,
  ) {
    const session = getWorkspace().sessionsById[sessionId];
    return (
      lifecycleGeneration === generation
      && startRequests.get(sessionId) === requestId
      && session?.connectionId === connectionId
    );
  }

  function isCurrentBackend(
    sessionId: string,
    backendAgentId: string,
    connectionId: string,
  ) {
    const session = getWorkspace().sessionsById[sessionId];
    return (
      session?.backendAgentId === backendAgentId
      && session.connectionId === connectionId
      && session.status === "running"
      && !exitingAgentIds.has(backendAgentId)
    );
  }

  function isSessionOnCurrentConnection(connectionId: string) {
    return Boolean(connectionId && options.getConnection().connectionId === connectionId);
  }

  return {
    detectIfNeeded,
    detectAndStartActive,
    ensureSessionStarted,
    startSession,
    handleExit,
    drainOutput,
    handleOutput,
    resetWorkspace,
  };
}
