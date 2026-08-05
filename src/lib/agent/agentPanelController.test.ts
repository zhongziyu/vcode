import { describe, expect, it, vi } from "vitest";
import {
  agentPanelThreadSettings,
  createAgentPanelController,
  createAgentPanelState,
  type AgentPanelContext,
  type AgentPanelState,
} from "./agentPanelController";
import {
  createAgentWorkspaceState,
  type AgentWorkspaceState,
} from "./agentWorkspaceModel";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

function harness() {
  let state = createAgentPanelState();
  let workspace = createAgentWorkspaceState();
  let context: AgentPanelContext = {
    connection: { connectionId: "conn-1", hostAlias: "dev" },
    currentPath: "/work",
  };
  const statuses: string[] = [];
  const detectIfNeeded = vi.fn(async () => true);
  const detectAndStartActive = vi.fn(async () => true);
  const ensureSessionStarted = vi.fn(async () => true);
  const startSession = vi.fn(async () => true);
  const refreshSessionDataIfIdle = vi.fn();
  const controller = createAgentPanelController({
    getState: () => state,
    setState: (next) => {
      state = next;
    },
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
    getContext: () => context,
    detectIfNeeded,
    detectAndStartActive,
    ensureSessionStarted,
    startSession,
    refreshSessionDataIfIdle,
    setStatus: (message) => statuses.push(message),
  });

  return {
    controller,
    get state(): AgentPanelState {
      return state;
    },
    get workspace(): AgentWorkspaceState {
      return workspace;
    },
    set workspace(next: AgentWorkspaceState) {
      workspace = next;
    },
    get context() {
      return context;
    },
    set context(next: AgentPanelContext) {
      context = next;
    },
    statuses,
    detectIfNeeded,
    detectAndStartActive,
    ensureSessionStarted,
    startSession,
    refreshSessionDataIfIdle,
  };
}

describe("agentPanelController", () => {
  it("builds thread settings from its canonical panel state", () => {
    const state = createAgentPanelState();

    expect(state).toEqual({
      approvalProfile: "approve",
      reasoningEffort: "high",
      model: "gpt-5.5",
    });
    expect(agentPanelThreadSettings({
      approvalProfile: "ask",
      reasoningEffort: "medium",
      model: "gpt-test",
    })).toMatchObject({
      approvalProfile: "ask",
      approvalPolicy: "untrusted",
      approvalsReviewer: "user",
      sandbox: "workspace-write",
      networkAccess: true,
      reasoningEffort: "medium",
      model: "gpt-test",
    });
  });

  it("updates model, reasoning, and approval settings independently", () => {
    const app = harness();

    app.controller.updateApprovalProfile("full");
    app.controller.updateReasoningEffort("ultra");
    app.controller.updateModel("gpt-next");

    expect(app.state).toEqual({
      approvalProfile: "full",
      reasoningEffort: "ultra",
      model: "gpt-next",
    });
    expect(app.statuses).toEqual([
      "Codex approval: full",
      "Codex reasoning: ultra",
      "Codex model: gpt-next",
    ]);
  });

  it("rejects opening without an active connection", async () => {
    const app = harness();
    app.context = {
      connection: { connectionId: "", hostAlias: "" },
      currentPath: ".",
    };

    expect(await app.controller.openAt("/work")).toBe(false);

    expect(app.workspace.sessionOrder).toEqual([]);
    expect(app.detectIfNeeded).not.toHaveBeenCalled();
    expect(app.statuses.at(-1)).toBe("Not connected");
  });

  it("creates one session at the requested cwd with a settings snapshot", async () => {
    const app = harness();
    app.controller.updateApprovalProfile("ask");
    app.controller.updateReasoningEffort("medium");
    app.controller.updateModel("gpt-test");

    expect(await app.controller.openAt("/work/project")).toBe(true);

    const sessionId = app.workspace.activeSessionId;
    expect(app.workspace.sessionsById[sessionId]).toMatchObject({
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work/project",
      protocol: {
        requestedThreadSettings: {
          approvalProfile: "ask",
          reasoningEffort: "medium",
          model: "gpt-test",
        },
      },
    });
    expect(app.detectIfNeeded).toHaveBeenCalledOnce();
    expect(app.startSession).toHaveBeenCalledWith(sessionId);
    expect(app.statuses).toContain("Codex session: /work/project");
  });

  it("keeps the created session visible when detection is unavailable", async () => {
    const app = harness();
    app.detectIfNeeded.mockResolvedValueOnce(false);

    expect(await app.controller.openAt("/work")).toBe(false);

    expect(app.workspace.visible).toBe(true);
    expect(app.workspace.sessionOrder).toHaveLength(1);
    expect(app.startSession).not.toHaveBeenCalled();
  });

  it("reuses the existing session instead of creating another one", async () => {
    const app = harness();
    await app.controller.openAt("/work/first");
    app.controller.hide();
    app.detectIfNeeded.mockClear();
    app.startSession.mockClear();

    expect(await app.controller.openAt("/work/second")).toBe(true);

    expect(app.workspace.visible).toBe(true);
    expect(app.workspace.sessionOrder).toHaveLength(1);
    expect(app.workspace.sessionsById[app.workspace.activeSessionId].cwd).toBe("/work/first");
    expect(app.ensureSessionStarted).toHaveBeenCalledWith(app.workspace.activeSessionId);
    expect(app.refreshSessionDataIfIdle).toHaveBeenCalledWith(
      app.workspace.activeSessionId,
    );
    expect(app.detectIfNeeded).not.toHaveBeenCalled();
    expect(app.startSession).not.toHaveBeenCalled();
  });

  it("toggles a visible panel closed without stopping its session", async () => {
    const app = harness();
    await app.controller.openAt("/work");
    app.startSession.mockClear();

    expect(await app.controller.toggle()).toBe(true);

    expect(app.workspace.visible).toBe(false);
    expect(app.workspace.sessionOrder).toHaveLength(1);
    expect(app.startSession).not.toHaveBeenCalled();
    expect(app.statuses.at(-1)).toBe("Codex hidden");
  });

  it("opens the current directory when toggled without a session", async () => {
    const app = harness();
    app.context = { ...app.context, currentPath: "/work/current" };

    expect(await app.controller.toggle()).toBe(true);

    const session = app.workspace.sessionsById[app.workspace.activeSessionId];
    expect(session.cwd).toBe("/work/current");
  });

  it("does not start a session after the connection lifecycle is invalidated", async () => {
    const app = harness();
    const detection = deferred<boolean>();
    app.detectIfNeeded.mockReturnValueOnce(detection.promise);
    const opening = app.controller.openAt("/work");
    await settle();

    app.controller.invalidateConnection();
    app.workspace = createAgentWorkspaceState();
    app.context = {
      connection: { connectionId: "conn-2", hostAlias: "prod" },
      currentPath: "/srv",
    };
    detection.resolve(true);

    expect(await opening).toBe(false);
    expect(app.startSession).not.toHaveBeenCalled();
    expect(app.workspace.sessionOrder).toEqual([]);
  });

  it("does not refresh an old session after connection reset", async () => {
    const app = harness();
    await app.controller.openAt("/work");
    app.controller.hide();
    const ready = deferred<boolean>();
    app.ensureSessionStarted.mockReturnValueOnce(ready.promise);
    const showing = app.controller.showExisting();
    await settle();

    app.controller.invalidateConnection();
    app.workspace = createAgentWorkspaceState();
    app.context = {
      connection: { connectionId: "conn-2", hostAlias: "prod" },
      currentPath: "/srv",
    };
    ready.resolve(true);

    expect(await showing).toBe(false);
    expect(app.refreshSessionDataIfIdle).not.toHaveBeenCalled();
  });

  it("delegates an explicit detection request to the process controller", async () => {
    const app = harness();

    expect(await app.controller.detect(true)).toBe(true);
    expect(app.detectAndStartActive).toHaveBeenCalledWith(true);
  });
});
