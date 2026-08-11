import { describe, expect, it, vi } from "vitest";
import type { AgentSnapshot } from "../api/api";
import {
  appendAgentSessionOutput,
  createAgentWorkspaceSession,
  createAgentWorkspaceState,
  resolveAgentSessionStarted,
  type AgentProtocolState,
  type AgentWorkspaceState,
} from "./agentWorkspaceModel";
import { createAgentProtocolController } from "./agentProtocolController";
import {
  codexThreadStartSettingsForProfile,
  type CodexApprovalRequest,
} from "./codexAppServerProtocol";

function backendSnapshot(): AgentSnapshot {
  return {
    agentId: "backend-1",
    connectionId: "conn-1",
    hostAlias: "dev",
    cwd: "/work",
    phase: "running",
    message: "Codex app-server running",
  };
}

function runningWorkspace(): AgentWorkspaceState {
  const created = createAgentWorkspaceSession(
    createAgentWorkspaceState(),
    { connectionId: "conn-1", hostAlias: "dev" },
    "/work",
  ).state;
  return resolveAgentSessionStarted(created, "agent-1", backendSnapshot());
}

function withProtocol(
  workspace: AgentWorkspaceState,
  update: Partial<AgentProtocolState>,
): AgentWorkspaceState {
  const session = workspace.sessionsById["agent-1"];
  return {
    ...workspace,
    sessionsById: {
      ...workspace.sessionsById,
      "agent-1": {
        ...session,
        protocol: {
          ...session.protocol,
          ...update,
        },
      },
    },
  };
}

function approval(): CodexApprovalRequest {
  return {
    requestId: "approval-1",
    rpcId: 91,
    method: "item/commandExecution/requestApproval",
    kind: "command",
    title: "Run command?",
    subject: "curl https://example.com",
    reason: "Network access",
    cwd: "/work",
    details: [],
    canApproveForSession: true,
    params: {},
  };
}

function harness() {
  let workspace = runningWorkspace();
  let settings = codexThreadStartSettingsForProfile("approve", {
    model: "gpt-5.5",
    reasoningEffort: "high",
  });
  const statuses: string[] = [];
  const writes: string[] = [];
  const writeAgentSession = vi.fn(async (_backendAgentId: string, data: string) => {
    writes.push(data);
    return true;
  });
  const controller = createAgentProtocolController({
    getWorkspace: () => workspace,
    setWorkspace: (next) => {
      workspace = next;
    },
    getAppVersion: () => "0.1.0",
    getThreadSettings: () => settings,
    writeAgentSession,
    setStatus: (message) => statuses.push(message),
    errorMessage: (error) => error instanceof Error ? error.message : String(error),
  });

  return {
    controller,
    get workspace(): AgentWorkspaceState {
      return workspace;
    },
    set workspace(next: AgentWorkspaceState) {
      workspace = next;
    },
    set settings(next: typeof settings) {
      settings = next;
    },
    statuses,
    writes,
    writeAgentSession,
  };
}

function parsedWrites(app: ReturnType<typeof harness>) {
  return app.writes.map((line) => JSON.parse(line.trim()) as Record<string, unknown>);
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("agentProtocolController", () => {
  it("bootstraps initialize with a reserved request id", async () => {
    const app = harness();

    expect(await app.controller.bootstrap("agent-1", "backend-1")).toBe(true);

    expect(parsedWrites(app)).toEqual([{
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "vcode", title: "vcode", version: "0.1.0" },
        capabilities: { requestAttestation: false, experimentalApi: true },
      },
    }]);
    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      status: "initializing",
      initializeRequestId: 1,
      nextRequestId: 2,
    });
    expect(app.workspace.sessionsById["agent-1"].protocol.messages.at(-1)).toMatchObject({
      direction: "outbound",
      method: "initialize",
    });
  });

  it("continues initialized protocol with initialized and thread/start", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "initialized",
      initializeRequestId: 1,
      nextRequestId: 2,
    });

    expect(await app.controller.continueAfterInitialize("agent-1")).toBe(true);

    expect(parsedWrites(app)).toEqual([
      { method: "initialized", params: {} },
      expect.objectContaining({
        id: 2,
        method: "thread/start",
        params: expect.objectContaining({
          cwd: "/work",
          sandbox: "workspace-write",
          model: "gpt-5.5",
        }),
      }),
    ]);
    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      status: "startingThread",
      threadStartRequestId: 2,
      nextRequestId: 3,
    });
  });

  it("starts a turn on the live thread and records the user message", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-1",
    });

    expect(await app.controller.sendPrompt("agent-1", "hello")).toBe(true);

    expect(parsedWrites(app)[0]).toMatchObject({
      id: 1,
      method: "turn/start",
      params: {
        threadId: "thread-1",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        model: "gpt-5.5",
        effort: "high",
        input: [{ type: "text", text: "hello" }],
      },
    });
    const protocol = app.workspace.sessionsById["agent-1"].protocol;
    expect(protocol.status).toBe("turnRunning");
    expect(protocol.chatMessages.at(-1)).toMatchObject({ role: "user", text: "hello" });
  });

  it("interrupts the active remote turn instead of only changing the UI", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "turnRunning",
      threadId: "thread-1",
      activeTurnId: "turn-1",
      activeTurnRequestId: 3,
      nextRequestId: 4,
    });

    expect(await app.controller.interruptTurn("agent-1")).toBe(true);
    expect(parsedWrites(app)).toEqual([{
      id: 4,
      method: "turn/interrupt",
      params: { threadId: "thread-1", turnId: "turn-1" },
    }]);
    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      status: "turnStopping",
      interruptRequestId: 4,
    });
  });

  it("queues stop until the app-server returns the turn id", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "turnRunning",
      threadId: "thread-1",
      activeTurnRequestId: 3,
      nextRequestId: 4,
    });

    expect(await app.controller.interruptTurn("agent-1")).toBe(true);
    expect(app.writes).toHaveLength(0);
    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      status: "turnStopping",
      interruptRequestId: 0,
    });

    app.workspace = withProtocol(app.workspace, { activeTurnId: "turn-1" });
    app.controller.handleOutputApplied("agent-1", 0);
    await flushPromises();
    expect(parsedWrites(app)).toEqual([{
      id: 4,
      method: "turn/interrupt",
      params: { threadId: "thread-1", turnId: "turn-1" },
    }]);
  });

  it("resumes a selected remote history thread before sending its prompt", async () => {
    const app = harness();
    const session = app.workspace.sessionsById["agent-1"];
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-live",
      remoteHistory: {
        ...session.protocol.remoteHistory,
        selected: {
          ...session.protocol.remoteHistory.selected,
          status: "ready",
          threadId: "thread-history",
        },
      },
    });

    expect(await app.controller.sendPrompt("agent-1", "continue this")).toBe(true);

    expect(parsedWrites(app)[0]).toMatchObject({
      id: 1,
      method: "thread/resume",
      params: { threadId: "thread-history", excludeTurns: true },
    });
    expect(app.workspace.sessionsById["agent-1"].protocol.pendingResumeTurn).toMatchObject({
      status: "resuming",
      threadId: "thread-history",
      text: "continue this",
      resumeRequestId: 1,
    });
  });

  it("sends the deferred turn after thread resume becomes ready", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-history",
      pendingResumeTurn: {
        status: "readyToSend",
        threadId: "thread-history",
        text: "continue this",
        resumeRequestId: 1,
      },
      nextRequestId: 2,
    });

    expect(await app.controller.sendReadyResumePrompt("agent-1")).toBe(true);

    expect(parsedWrites(app)[0]).toMatchObject({
      id: 2,
      method: "turn/start",
      params: { threadId: "thread-history" },
    });
    expect(app.workspace.sessionsById["agent-1"].protocol.pendingResumeTurn).toBeNull();
  });

  it("forks before an edited user turn and starts the edited prompt on the fork", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-original",
      chatMessages: [
        {
          messageId: "chat-1",
          role: "user",
          text: "old prompt",
          status: "complete",
          turnId: "turn-old",
        },
        {
          messageId: "chat-2",
          role: "assistant",
          text: "old answer",
          status: "complete",
        },
        {
          messageId: "chat-3",
          role: "user",
          text: "later prompt",
          status: "complete",
          turnId: "turn-later",
        },
        {
          messageId: "chat-4",
          role: "assistant",
          text: "later answer",
          status: "complete",
        },
      ],
    });

    expect(await app.controller.editUserMessage(
      "agent-1",
      "chat-1",
      "turn-old",
      "edited prompt",
    )).toBe(true);
    expect(parsedWrites(app)[0]).toMatchObject({
      id: 1,
      method: "thread/fork",
      params: {
        threadId: "thread-original",
        beforeTurnId: "turn-old",
        excludeTurns: true,
      },
    });

    app.workspace = appendAgentSessionOutput(app.workspace, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: JSON.stringify({
        id: 1,
        result: { thread: { id: "thread-edited" } },
      }) + "\n",
    });
    app.controller.handleOutputApplied("agent-1", 0);
    await flushPromises();

    expect(parsedWrites(app).map((message) => message.method)).toEqual([
      "thread/fork",
      "turn/start",
    ]);
    expect(parsedWrites(app)[1]).toMatchObject({
      id: 2,
      method: "turn/start",
      params: {
        threadId: "thread-edited",
        input: [{ type: "text", text: "edited prompt" }],
      },
    });
    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      status: "turnRunning",
      threadId: "thread-edited",
      pendingEdit: null,
      chatMessages: [{
        role: "user",
        text: "edited prompt",
      }],
    });
  });

  it("rolls back the selected history thread when its last user message is edited", async () => {
    const app = harness();
    const session = app.workspace.sessionsById["agent-1"];
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-live",
      remoteHistory: {
        ...session.protocol.remoteHistory,
        selected: {
          ...session.protocol.remoteHistory.selected,
          status: "ready",
          threadId: "thread-history",
          messages: [
            {
              messageId: "history-user-1",
              role: "user",
              text: "first prompt",
              turnId: "turn-1",
              itemId: "item-user-1",
            },
            {
              messageId: "history-assistant-1",
              role: "assistant",
              text: "first answer",
              turnId: "turn-1",
              itemId: "item-assistant-1",
            },
            {
              messageId: "history-user-2",
              role: "user",
              text: "last prompt",
              turnId: "turn-2",
              itemId: "item-user-2",
            },
            {
              messageId: "history-assistant-2",
              role: "assistant",
              text: "last answer",
              turnId: "turn-2",
              itemId: "item-assistant-2",
            },
          ],
        },
      },
    });

    expect(await app.controller.editUserMessage(
      "agent-1",
      "history-user-2",
      "turn-2",
      "edited last prompt",
    )).toBe(true);
    expect(parsedWrites(app)[0]).toMatchObject({
      method: "thread/rollback",
      params: {
        threadId: "thread-history",
        numTurns: 1,
      },
    });
    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      threadId: "thread-history",
      pendingEdit: {
        strategy: "rollback",
        targetMessageId: "history:3:history-user-2",
      },
      remoteHistory: {
        selected: {
          status: "ready",
          threadId: "thread-history",
        },
      },
    });

    app.workspace = appendAgentSessionOutput(app.workspace, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: JSON.stringify({
        id: 1,
        result: { thread: { id: "thread-history" } },
      }) + "\n",
    });
    app.controller.handleOutputApplied("agent-1", 0);
    await flushPromises();

    expect(parsedWrites(app)[1]).toMatchObject({
      method: "turn/start",
      params: {
        threadId: "thread-history",
        input: [{ type: "text", text: "edited last prompt" }],
      },
    });
    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      status: "turnRunning",
      threadId: "thread-history",
      remoteHistory: {
        selected: { status: "idle" },
      },
      chatMessages: [
        { role: "user", text: "first prompt", turnId: "turn-1" },
        { role: "assistant", text: "first answer", turnId: "turn-1" },
        { role: "user", text: "edited last prompt" },
      ],
    });
  });

  it("rejects editing without a turn id or non-empty text", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-1",
    });

    expect(await app.controller.editUserMessage("agent-1", "chat-1", "", "hello")).toBe(false);
    expect(await app.controller.editUserMessage("agent-1", "chat-1", "turn-1", "  ")).toBe(false);
    expect(app.writes).toEqual([]);
  });

  it("clears a failed edit fork without leaving a pending edit", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-1",
      chatMessages: [{
        messageId: "chat-1",
        role: "user",
        text: "prompt",
        status: "complete",
        turnId: "turn-1",
      }],
    });

    expect(await app.controller.editUserMessage("agent-1", "chat-1", "turn-1", "changed")).toBe(true);
    app.workspace = appendAgentSessionOutput(app.workspace, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: JSON.stringify({
        id: 1,
        error: { code: -32602, message: "rollback refused" },
      }) + "\n",
    });

    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      message: "Could not edit Codex message: rollback refused",
      pendingEdit: null,
    });
  });

  it("loads history and models once when their state is idle", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-1",
    });

    app.controller.refreshSessionDataIfIdle("agent-1");
    await flushPromises();

    expect(parsedWrites(app).map((message) => message.method)).toEqual([
      "thread/list",
      "model/list",
    ]);
    const protocol = app.workspace.sessionsById["agent-1"].protocol;
    expect(protocol.remoteHistory).toMatchObject({ status: "loading", listRequestId: 1 });
    expect(protocol.modelList).toMatchObject({ status: "loading", requestId: 2 });

    app.controller.refreshSessionDataIfIdle("agent-1");
    await flushPromises();
    expect(app.writes).toHaveLength(2);
  });

  it("loads a remote thread with full turn items", async () => {
    const app = harness();

    expect(await app.controller.readHistoryThread("agent-1", "thread-9")).toBe(true);

    expect(parsedWrites(app)[0]).toEqual({
      id: 1,
      method: "thread/turns/list",
      params: {
        threadId: "thread-9",
        cursor: null,
        limit: 20,
        sortDirection: "desc",
        itemsView: "full",
      },
    });
    expect(app.workspace.sessionsById["agent-1"].protocol.remoteHistory.selected)
      .toMatchObject({ status: "loading", threadId: "thread-9", readRequestId: 1 });
  });

  it("sends and resolves an approval response", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      pendingApprovals: [approval()],
    });

    expect(await app.controller.respondToApproval(
      "agent-1",
      "approval-1",
      "approveForSession",
    )).toBe(true);

    expect(parsedWrites(app)[0]).toEqual({
      id: 91,
      result: { decision: "acceptForSession" },
    });
    expect(app.workspace.sessionsById["agent-1"].protocol.pendingApprovals).toEqual([]);
    expect(app.statuses.at(-1)).toBe("Codex approval sent");
  });

  it("marks the protocol failed when an active backend write fails", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-1",
    });
    app.writeAgentSession.mockRejectedValueOnce(new Error("write failed"));

    expect(await app.controller.sendPrompt("agent-1", "hello")).toBe(false);

    expect(app.workspace.sessionsById["agent-1"].protocol).toMatchObject({
      status: "failed",
      message: "write failed",
    });
    expect(app.statuses.at(-1)).toBe("write failed");
  });

  it("does not append a late write result after workspace reset", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-1",
    });
    let resolveWrite: ((value: boolean) => void) | undefined;
    app.writeAgentSession.mockImplementationOnce(async (_agentId, data) => {
      app.writes.push(data);
      return new Promise((resolve) => {
        resolveWrite = resolve;
      });
    });
    const sending = app.controller.sendPrompt("agent-1", "hello");
    await flushPromises();

    app.workspace = createAgentWorkspaceState();
    resolveWrite?.(true);

    expect(await sending).toBe(false);
    expect(app.workspace.sessionOrder).toEqual([]);
  });

  it("reacts to initialized output by starting the thread", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "initialized",
      initializeRequestId: 1,
      nextRequestId: 2,
      message: "Codex app-server initialized",
    });

    app.controller.handleOutputApplied("agent-1", 0);
    await flushPromises();

    expect(parsedWrites(app).map((message) => message.method)).toEqual([
      "initialized",
      "thread/start",
    ]);
    expect(app.workspace.sessionsById["agent-1"].protocol.status).toBe("startingThread");
  });

  it("refreshes models and history after a completed turn", async () => {
    const app = harness();
    app.workspace = withProtocol(app.workspace, {
      status: "threadReady",
      threadId: "thread-1",
      completedTurnCount: 2,
      message: "Codex thread ready",
    });

    app.controller.handleOutputApplied("agent-1", 1);
    await flushPromises();

    expect(parsedWrites(app).map((message) => message.method)).toEqual([
      "model/list",
      "thread/list",
    ]);
    expect(app.statuses).toContain("Codex thread ready");
  });

  it("guards commands when no backend thread is ready", async () => {
    const app = harness();

    expect(await app.controller.sendPrompt("agent-1", "hello")).toBe(false);
    expect(await app.controller.readHistoryThread("agent-1", "")).toBe(false);
    expect(await app.controller.respondToApproval("agent-1", "missing", "deny")).toBe(false);

    expect(app.writes).toEqual([]);
    expect(app.statuses).toContain("Codex thread is not ready");
    expect(app.statuses).toContain("No remote Codex thread selected");
    expect(app.statuses).toContain("Approval request is no longer pending");
  });
});
