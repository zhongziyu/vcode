import { describe, expect, it } from "vitest";
import {
  activateTerminalWorkspaceSession,
  activeTerminalWorkspaceSession,
  createTerminalWorkspaceSession,
  createTerminalWorkspaceState,
  hideTerminalWorkspace,
  removeTerminalWorkspaceSession,
  resetTerminalWorkspace,
  terminalWorkspaceSessionDisplayName,
  terminalWorkspaceSessionIdForTerminal,
  terminalWorkspaceSessionTitle,
  terminalWorkspaceSessions,
  toggleTerminalWorkspaceVisibility,
  updateTerminalWorkspaceSession,
} from "./terminalWorkspaceModel";

const connected = {
  connectionId: "conn-1",
  hostAlias: "dev",
};

function withSessions(count: number) {
  let state = createTerminalWorkspaceState();
  for (let index = 0; index < count; index += 1) {
    state = createTerminalWorkspaceSession(state, connected).state;
  }

  return state;
}

describe("terminalWorkspaceModel", () => {
  it("starts hidden with no sessions", () => {
    const state = createTerminalWorkspaceState();

    expect(state).toEqual({
      visible: false,
      activeSessionId: "",
      sessionOrder: [],
      sessionsById: {},
      nextOrdinal: 1,
    });
    expect(activeTerminalWorkspaceSession(state)).toBeNull();
    expect(terminalWorkspaceSessions(state)).toEqual([]);
  });

  it("creates visible terminal sessions with stable labels and active selection", () => {
    const first = createTerminalWorkspaceSession(createTerminalWorkspaceState(), connected);
    const second = createTerminalWorkspaceSession(first.state, connected);

    expect(first.session).toMatchObject({
      sessionId: "terminal-1",
      ordinal: 1,
      label: "Terminal 1",
      cwd: ".",
    });
    expect(second.session).toMatchObject({
      sessionId: "terminal-2",
      ordinal: 2,
      label: "Terminal 2",
      cwd: ".",
    });
    expect(second.state).toMatchObject({
      visible: true,
      activeSessionId: "terminal-2",
      sessionOrder: ["terminal-1", "terminal-2"],
      nextOrdinal: 3,
    });
    expect(second.state.sessionsById["terminal-2"].state.panel).toMatchObject({
      open: true,
      connectionId: "conn-1",
      status: "ready",
    });
  });

  it("stores the cwd selected at terminal creation time", () => {
    const result = createTerminalWorkspaceSession(
      createTerminalWorkspaceState(),
      connected,
      "/work/project",
    );

    expect(result.session.cwd).toBe("/work/project");
    expect(result.state.sessionsById["terminal-1"].cwd).toBe("/work/project");
  });

  it("toggles visibility without removing existing sessions", () => {
    const state = withSessions(1);
    const hidden = toggleTerminalWorkspaceVisibility(state);
    const shown = toggleTerminalWorkspaceVisibility(hidden);

    expect(hidden.visible).toBe(false);
    expect(hidden.sessionOrder).toEqual(["terminal-1"]);
    expect(shown.visible).toBe(true);
    expect(shown.sessionOrder).toEqual(["terminal-1"]);
  });

  it("clears connection-scoped sessions while preserving ordinals", () => {
    const state = withSessions(2);

    expect(resetTerminalWorkspace(state)).toEqual({
      visible: false,
      activeSessionId: "",
      sessionOrder: [],
      sessionsById: {},
      nextOrdinal: 3,
    });
  });

  it("does not toggle an empty workspace visible", () => {
    const state = createTerminalWorkspaceState();

    expect(toggleTerminalWorkspaceVisibility(state)).toBe(state);
  });

  it("activates sessions and forces the workspace visible", () => {
    const state = hideTerminalWorkspace(withSessions(2));
    const activated = activateTerminalWorkspaceSession(state, "terminal-1");

    expect(activated.visible).toBe(true);
    expect(activated.activeSessionId).toBe("terminal-1");
    expect(activeTerminalWorkspaceSession(activated)?.label).toBe("Terminal 1");
  });

  it("ignores activation of missing sessions", () => {
    const state = withSessions(1);

    expect(activateTerminalWorkspaceSession(state, "missing")).toBe(state);
  });

  it("updates one session without touching ordering", () => {
    const state = withSessions(2);
    const updated = updateTerminalWorkspaceSession(state, "terminal-1", (session) => ({
      ...session,
      label: "Renamed",
    }));

    expect(updated.sessionOrder).toEqual(["terminal-1", "terminal-2"]);
    expect(updated.sessionsById["terminal-1"].label).toBe("Renamed");
    expect(updated.sessionsById["terminal-2"].label).toBe("Terminal 2");
  });

  it("uses process titles as terminal display names when available", () => {
    const state = updateTerminalWorkspaceSession(withSessions(1), "terminal-1", (session) => ({
      ...session,
      state: {
        ...session.state,
        panel: {
          ...session.state.panel,
          processTitle: "zsh",
        },
      },
    }));

    expect(terminalWorkspaceSessionDisplayName(state.sessionsById["terminal-1"])).toBe("zsh");
    expect(terminalWorkspaceSessionTitle(state.sessionsById["terminal-1"])).toBe("zsh - dev");
  });

  it("removes inactive sessions without changing active session", () => {
    const state = withSessions(2);
    const result = removeTerminalWorkspaceSession(state, "terminal-1");

    expect(result.removedSession?.label).toBe("Terminal 1");
    expect(result.state.activeSessionId).toBe("terminal-2");
    expect(result.state.sessionOrder).toEqual(["terminal-2"]);
    expect(result.state.visible).toBe(true);
  });

  it("falls back to a neighboring active session when active is removed", () => {
    const state = withSessions(3);
    const result = removeTerminalWorkspaceSession(state, "terminal-2");

    expect(result.state.activeSessionId).toBe("terminal-3");
    expect(result.state.sessionOrder).toEqual(["terminal-1", "terminal-3"]);
  });

  it("hides the workspace after removing the final session", () => {
    const state = withSessions(1);
    const result = removeTerminalWorkspaceSession(state, "terminal-1");

    expect(result.state).toMatchObject({
      visible: false,
      activeSessionId: "",
      sessionOrder: [],
    });
  });

  it("finds the workspace session for backend terminal ids", () => {
    const state = updateTerminalWorkspaceSession(withSessions(2), "terminal-2", (session) => ({
      ...session,
      state: {
        ...session.state,
        panel: {
          ...session.state.panel,
          terminalId: "backend-2",
        },
      },
    }));

    expect(terminalWorkspaceSessionIdForTerminal(state, "backend-2")).toBe("terminal-2");
    expect(terminalWorkspaceSessionIdForTerminal(state, "missing")).toBe("");
  });
});
