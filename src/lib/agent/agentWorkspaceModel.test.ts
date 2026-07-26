import { describe, expect, it } from "vitest";
import {
  activateAgentWorkspaceSession,
  activeAgentWorkspaceSession,
  agentWorkspaceSessions,
  appendAgentSessionOutput,
  beginAgentDiscovery,
  beginAgentSessionStart,
  createAgentWorkspaceSession,
  createAgentWorkspaceState,
  hideAgentWorkspace,
  resetAgentWorkspace,
  resolveAgentDiscoveryFailure,
  resolveAgentDiscoverySuccess,
  resolveAgentSessionExit,
  resolveAgentSessionStartFailure,
  resolveAgentSessionStarted,
  resolveAgentSessionStopped,
  shouldDetectAgentProvider,
} from "./agentWorkspaceModel";

const connection = {
  connectionId: "conn-1",
  hostAlias: "dev",
};

describe("agentWorkspaceModel", () => {
  it("starts hidden with unknown Codex discovery", () => {
    const state = createAgentWorkspaceState();

    expect(state.visible).toBe(false);
    expect(state.activeSessionId).toBe("");
    expect(state.discovery).toMatchObject({
      provider: "codex",
      status: "unknown",
      message: "Not checked",
    });
  });

  it("creates Codex sessions for explicit remote directories", () => {
    const created = createAgentWorkspaceSession(
      createAgentWorkspaceState(),
      connection,
      "/work/project",
    );

    expect(created.state.visible).toBe(true);
    expect(created.state.activeSessionId).toBe(created.session.sessionId);
    expect(created.session).toMatchObject({
      label: "Codex 1",
      backendAgentId: "",
      cwd: "/work/project",
      hostAlias: "dev",
      status: "ready",
    });
    expect(agentWorkspaceSessions(created.state)).toEqual([created.session]);
    expect(activeAgentWorkspaceSession(created.state)).toEqual(created.session);
  });

  it("tracks app-server start success and output by backend id", () => {
    let state = createAgentWorkspaceSession(
      createAgentWorkspaceState(),
      connection,
      "/work/project",
    ).state;

    state = beginAgentSessionStart(state, "agent-1");
    expect(state.sessionsById["agent-1"]).toMatchObject({
      status: "starting",
      message: "Starting Codex app-server",
    });

    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work/project",
      phase: "running",
      message: "Codex app-server running",
    });

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"jsonrpc\":\"2.0\"}\n",
    });

    expect(state.sessionsById["agent-1"]).toMatchObject({
      backendAgentId: "backend-1",
      status: "running",
      message: "Codex app-server running",
      lastOutputSerial: 1,
    });
    expect(state.sessionsById["agent-1"].outputs).toEqual([
      {
        serial: 1,
        stream: "stdout",
        data: "{\"jsonrpc\":\"2.0\"}\n",
      },
    ]);
  });

  it("records app-server start failures", () => {
    let state = createAgentWorkspaceSession(
      createAgentWorkspaceState(),
      connection,
      "/work/project",
    ).state;

    state = beginAgentSessionStart(state, "agent-1");
    state = resolveAgentSessionStartFailure(state, "agent-1", "node not found");

    expect(state.sessionsById["agent-1"]).toMatchObject({
      backendAgentId: "",
      status: "failed",
      message: "node not found",
    });
  });

  it("tracks app-server stop and exit events", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });

    state = resolveAgentSessionExit(state, {
      agentId: "backend-1",
      code: 1,
      message: "Codex app-server exited with code 1",
    });
    expect(state.sessionsById["agent-1"]).toMatchObject({
      status: "failed",
      message: "Codex app-server exited with code 1",
    });

    state = resolveAgentSessionStopped(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "stopped",
      message: "Stopped",
    });
    expect(state.sessionsById["agent-1"]).toMatchObject({
      status: "stopped",
      message: "Stopped",
    });
  });

  it("activates existing sessions and ignores missing sessions", () => {
    let state = createAgentWorkspaceState();
    state = createAgentWorkspaceSession(state, connection, "/one").state;
    state = createAgentWorkspaceSession(state, connection, "/two").state;

    state = activateAgentWorkspaceSession(state, "agent-1");
    expect(state.activeSessionId).toBe("agent-1");

    const unchanged = activateAgentWorkspaceSession(state, "missing");
    expect(unchanged).toBe(state);
  });

  it("tracks successful Codex discovery", () => {
    let state = createAgentWorkspaceState();
    const discovery = beginAgentDiscovery(state, connection);
    state = resolveAgentDiscoverySuccess(discovery.state, discovery.request, {
      found: true,
      path: "/home/zzy/.local/bin/codex",
      version: "codex 1.2.3",
      appServerSupported: true,
      error: null,
    });

    expect(state.discovery).toMatchObject({
      status: "ready",
      found: true,
      path: "/home/zzy/.local/bin/codex",
      version: "codex 1.2.3",
      appServerSupported: true,
      message: "Ready: codex 1.2.3",
    });
  });

  it("keeps installed Codex unavailable when app-server is missing", () => {
    let state = createAgentWorkspaceState();
    const discovery = beginAgentDiscovery(state, connection);
    state = resolveAgentDiscoverySuccess(discovery.state, discovery.request, {
      found: true,
      path: "/usr/bin/codex",
      version: "codex 0.1.0",
      appServerSupported: false,
      error: "codex app-server --help exited with 2",
    });

    expect(state.discovery).toMatchObject({
      status: "unavailable",
      found: true,
      appServerSupported: false,
      message: "codex app-server --help exited with 2",
    });
  });

  it("ignores stale discovery results", () => {
    let state = createAgentWorkspaceState();
    const first = beginAgentDiscovery(state, connection);
    const second = beginAgentDiscovery(first.state, {
      connectionId: "conn-2",
      hostAlias: "prod",
    });

    state = resolveAgentDiscoverySuccess(second.state, first.request, {
      found: true,
      path: "/usr/bin/codex",
      version: "codex stale",
      appServerSupported: true,
      error: null,
    });

    expect(state.discovery).toMatchObject({
      connectionId: "conn-2",
      status: "detecting",
    });
  });

  it("records discovery failures without closing the panel", () => {
    const discovery = beginAgentDiscovery(createAgentWorkspaceState(), connection);
    const state = resolveAgentDiscoveryFailure(
      discovery.state,
      discovery.request,
      "ssh failed",
    );

    expect(state.visible).toBe(true);
    expect(state.discovery).toMatchObject({
      status: "failed",
      message: "ssh failed",
      appServerSupported: false,
    });
  });

  it("detects again after connection changes or failures", () => {
    let state = createAgentWorkspaceState();
    expect(shouldDetectAgentProvider(state, connection)).toBe(true);

    const discovery = beginAgentDiscovery(state, connection);
    expect(shouldDetectAgentProvider(discovery.state, connection)).toBe(false);

    state = resolveAgentDiscoveryFailure(discovery.state, discovery.request, "ssh failed");
    expect(shouldDetectAgentProvider(state, connection)).toBe(true);
    expect(shouldDetectAgentProvider(state, {
      connectionId: "conn-2",
      hostAlias: "prod",
    })).toBe(true);
  });

  it("resets connection scoped state while preserving ordinals", () => {
    let state = createAgentWorkspaceState();
    state = createAgentWorkspaceSession(state, connection, "/work").state;
    state = hideAgentWorkspace(state);
    state = resetAgentWorkspace(state);

    expect(state.nextOrdinal).toBe(2);
    expect(state.sessionOrder).toEqual([]);
    expect(state.discovery.status).toBe("unknown");
    expect(state.visible).toBe(false);
  });
});
