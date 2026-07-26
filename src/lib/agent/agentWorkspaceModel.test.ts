import { describe, expect, it } from "vitest";
import {
  activateAgentWorkspaceSession,
  activeAgentWorkspaceSession,
  agentWorkspaceSessions,
  beginAgentDiscovery,
  createAgentWorkspaceSession,
  createAgentWorkspaceState,
  hideAgentWorkspace,
  resetAgentWorkspace,
  resolveAgentDiscoveryFailure,
  resolveAgentDiscoverySuccess,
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
      cwd: "/work/project",
      hostAlias: "dev",
      status: "ready",
    });
    expect(agentWorkspaceSessions(created.state)).toEqual([created.session]);
    expect(activeAgentWorkspaceSession(created.state)).toEqual(created.session);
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
