import { describe, expect, it } from "vitest";
import {
  activateAgentWorkspaceSession,
  activeAgentWorkspaceSession,
  agentWorkspaceSessions,
  appendAgentProtocolOutbound,
  appendAgentSessionOutput,
  beginAgentDiscovery,
  beginAgentHistoryThreadResume,
  beginAgentHistoryThreadTurn,
  beginAgentModelList,
  beginAgentPendingResumeTurn,
  beginAgentProtocolBootstrap,
  beginAgentRemoteHistoryList,
  beginAgentRemoteHistoryTurnsList,
  beginAgentSessionStart,
  beginAgentTurn,
  beginAgentTurnInterrupt,
  clearAgentRemoteHistorySelection,
  createAgentWorkspaceSession,
  createAgentWorkspaceState,
  hideAgentWorkspace,
  openAgentLiveConversation,
  resetAgentWorkspace,
  resolveAgentDiscoveryFailure,
  resolveAgentDiscoverySuccess,
  markAgentProtocolThreadStarting,
  reserveAgentProtocolRequestId,
  resolveAgentApprovalRequest,
  resolveAgentSessionExit,
  resolveAgentSessionStartFailure,
  resolveAgentSessionStarted,
  resolveAgentSessionStopped,
  showAgentHistoryList,
  shouldDetectAgentProvider,
} from "./agentWorkspaceModel";
import { codexThreadStartSettingsForProfile } from "./codexAppServerProtocol";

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
      conversationView: "historyList",
      hasLiveThreadEntry: false,
    });
    expect(created.session.protocol.requestedThreadSettings).toMatchObject({
      approvalProfile: "approve",
      approvalPolicy: "on-request",
      approvalsReviewer: "auto_review",
      sandbox: "workspace-write",
      networkAccess: true,
      model: "gpt-5.5",
      reasoningEffort: "high",
      ephemeral: false,
    });
    expect(agentWorkspaceSessions(created.state)).toEqual([created.session]);
    expect(activeAgentWorkspaceSession(created.state)).toEqual(created.session);
  });

  it("preserves requested Codex thread settings across app-server start", () => {
    let state = createAgentWorkspaceSession(
      createAgentWorkspaceState(),
      connection,
      "/work/project",
      codexThreadStartSettingsForProfile("full"),
    ).state;

    state = beginAgentSessionStart(state, "agent-1");

    expect(state.sessionsById["agent-1"].protocol.requestedThreadSettings).toMatchObject({
      approvalProfile: "full",
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      model: "gpt-5.5",
      reasoningEffort: "high",
      ephemeral: false,
    });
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
    expect(state.sessionsById["agent-1"].protocol.messages[0]).toMatchObject({
      direction: "inbound",
      kind: "invalid",
      summary: "Invalid JSON-RPC message",
    });
  });

  it("tracks protocol request ids and outbound JSON-RPC messages", () => {
    let state = createAgentWorkspaceSession(
      createAgentWorkspaceState(),
      connection,
      "/work/project",
    ).state;
    const first = reserveAgentProtocolRequestId(state, "agent-1");
    state = first.state;
    const second = reserveAgentProtocolRequestId(state, "agent-1");
    state = appendAgentProtocolOutbound(second.state, "agent-1", {
      id: first.requestId,
      method: "initialize",
      params: {},
    });

    expect(first.requestId).toBe(1);
    expect(second.requestId).toBe(2);
    expect(state.sessionsById["agent-1"].protocol.nextRequestId).toBe(3);
    expect(state.sessionsById["agent-1"].protocol.messages).toEqual([
      {
        entryId: "outbound-1",
        serial: 1,
        direction: "outbound",
        kind: "request",
        requestId: "1",
        method: "initialize",
        summary: "initialize #1",
        raw: "{\"id\":1,\"method\":\"initialize\",\"params\":{}}",
      },
    ]);
  });

  it("parses split app-server stdout into protocol state", () => {
    let state = createAgentWorkspaceSession(
      createAgentWorkspaceState(),
      connection,
      "/work/project",
    ).state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work/project",
      phase: "running",
      message: "Codex app-server running",
    });
    state = beginAgentProtocolBootstrap(state, "agent-1", 1);
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":",
    });
    expect(state.sessionsById["agent-1"].protocol.stdoutBuffer).toBe(
      "{\"id\":2,\"result\":{\"thread\":",
    );

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: "{\"id\":\"thread-1\"}}}\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      message: "Codex thread ready",
      threadId: "thread-1",
      initializeRequestId: 1,
      threadStartRequestId: 2,
      stdoutBuffer: "",
    });
    expect(state.sessionsById["agent-1"].protocol.messages[0]).toMatchObject({
      direction: "inbound",
      kind: "response",
      requestId: "2",
      summary: "response #2",
    });
  });

  it("marks the protocol initialized after the initialize response", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = beginAgentProtocolBootstrap(state, "agent-1", 1);

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":1,\"result\":{\"userAgent\":\"codex\"}}\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "initialized",
      message: "Codex app-server initialized",
      initializeRequestId: 1,
    });
  });

  it("marks protocol failures from JSON-RPC error responses", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = beginAgentProtocolBootstrap(state, "agent-1", 1);

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":1,\"error\":{\"code\":-32602,\"message\":\"bad init\"}}\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "failed",
      message: "bad init",
    });
  });

  it("tracks Codex turns and assistant message deltas", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-1\"}}}\n",
    });

    state = beginAgentTurn(state, "agent-1", "hello", 3);
    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "turnRunning",
      message: "Codex is responding",
      threadActivity: {
        type: "active",
        activeFlags: [],
      },
      activeTurnRequestId: 3,
    });
    expect(state.sessionsById["agent-1"]).toMatchObject({
      conversationView: "liveThread",
      hasLiveThreadEntry: true,
    });
    expect(state.sessionsById["agent-1"].protocol.chatMessages).toEqual([
      {
        messageId: "chat-1",
        role: "user",
        text: "hello",
        status: "complete",
      },
    ]);

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: [
        "{\"id\":3,\"result\":{\"turn\":{\"id\":\"turn-1\"}}}",
        "{\"method\":\"turn/started\",\"params\":{\"turn\":{\"id\":\"turn-1\"}}}",
        "{\"method\":\"thread/status/changed\",\"params\":{\"threadId\":\"thread-1\",\"status\":{\"type\":\"active\",\"activeFlags\":[\"thinking\"]}}}",
        "{\"method\":\"item/reasoning/summaryTextDelta\",\"params\":{\"itemId\":\"reason-1\",\"turnId\":\"turn-1\",\"delta\":\"checking\"}}",
        "{\"method\":\"item/completed\",\"params\":{\"turnId\":\"turn-1\",\"item\":{\"id\":\"reason-1\",\"type\":\"reasoning\",\"summary\":[{\"text\":\"checking files\"}]}}}",
        "{\"method\":\"item/agentMessage/delta\",\"params\":{\"itemId\":\"item-1\",\"delta\":\"he\"}}",
        "{\"method\":\"item/agentMessage/delta\",\"params\":{\"itemId\":\"item-1\",\"delta\":\"llo\"}}",
        "{\"method\":\"thread/tokenUsage/updated\",\"params\":{\"threadId\":\"thread-1\",\"turnId\":\"turn-1\",\"tokenUsage\":{\"total\":{\"totalTokens\":123,\"inputTokens\":100,\"cachedInputTokens\":80,\"outputTokens\":23,\"reasoningOutputTokens\":5},\"modelContextWindow\":1000}}}",
        "{\"method\":\"thread/status/changed\",\"params\":{\"threadId\":\"thread-1\",\"status\":{\"type\":\"idle\"}}}",
        "{\"method\":\"turn/completed\",\"params\":{\"turn\":{\"id\":\"turn-1\"}}}",
      ].join("\n") + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      message: "Codex thread ready",
      threadActivity: {
        type: "idle",
        activeFlags: [],
      },
      tokenUsage: {
        totalTokens: 123,
        inputTokens: 100,
        cachedInputTokens: 80,
        outputTokens: 23,
        reasoningOutputTokens: 5,
        modelContextWindow: 1000,
      },
      activeTurnId: "",
      activeTurnRequestId: 0,
      completedTurnCount: 1,
    });
    expect(state.sessionsById["agent-1"].protocol.chatMessages).toEqual([
      {
        messageId: "chat-1",
        role: "user",
        text: "hello",
        status: "complete",
        turnId: "turn-1",
      },
      {
        messageId: "chat-2",
        role: "assistant",
        text: "hello",
        status: "complete",
        turnId: "turn-1",
      },
    ]);
    expect(state.sessionsById["agent-1"].protocol.reasoningBlocks).toHaveLength(1);
    expect(state.sessionsById["agent-1"].protocol.reasoningBlocks[0]).toMatchObject({
      itemId: "reason-1",
      turnId: "turn-1",
      text: "checking files",
      status: "complete",
    });
    expect(state.sessionsById["agent-1"].protocol.reasoningBlocks[0].startedAt).toEqual(expect.any(Number));
    expect(state.sessionsById["agent-1"].protocol.reasoningBlocks[0].endedAt).toEqual(expect.any(Number));
  });

  it("folds phased commentary into the turn reasoning and keeps only the final answer visible", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-1\"}}}\n",
    });
    state = beginAgentTurn(state, "agent-1", "inspect", 3);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: [
        JSON.stringify({ id: 3, result: { turn: { id: "turn-1" } } }),
        JSON.stringify({
          method: "item/started",
          params: {
            turnId: "turn-1",
            item: { id: "comment-1", type: "agentMessage", text: "", phase: "commentary" },
          },
        }),
        JSON.stringify({
          method: "item/agentMessage/delta",
          params: { itemId: "comment-1", turnId: "turn-1", delta: "Checking " },
        }),
      ].join("\n") + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol.chatMessages).toHaveLength(1);
    expect(state.sessionsById["agent-1"].protocol.reasoningBlocks[0]).toMatchObject({
      turnId: "turn-1",
      text: "Checking",
      status: "running",
    });

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 3,
      stream: "stdout",
      data: [
        JSON.stringify({
          method: "item/completed",
          params: {
            turnId: "turn-1",
            item: {
              id: "comment-1",
              type: "agentMessage",
              text: "Checking files",
              phase: "commentary",
            },
          },
        }),
        JSON.stringify({
          method: "item/started",
          params: {
            turnId: "turn-1",
            item: { id: "answer-1", type: "agentMessage", text: "", phase: "final_answer" },
          },
        }),
        JSON.stringify({
          method: "item/agentMessage/delta",
          params: { itemId: "answer-1", turnId: "turn-1", delta: "Done" },
        }),
        JSON.stringify({
          method: "item/completed",
          params: {
            turnId: "turn-1",
            item: {
              id: "answer-1",
              type: "agentMessage",
              text: "Done",
              phase: "final_answer",
            },
          },
        }),
        JSON.stringify({ method: "turn/completed", params: { turn: { id: "turn-1" } } }),
      ].join("\n") + "\n",
    });

    const protocol = state.sessionsById["agent-1"].protocol;
    expect(protocol.chatMessages).toMatchObject([
      { role: "user", text: "inspect", turnId: "turn-1" },
      { role: "assistant", text: "Done", turnId: "turn-1" },
    ]);
    expect(protocol.chatMessages).toHaveLength(2);
    expect(protocol.reasoningBlocks).toHaveLength(1);
    expect(protocol.reasoningBlocks[0]).toMatchObject({
      turnId: "turn-1",
      text: "Checking files",
      status: "complete",
    });
  });

  it("moves a legacy streamed assistant card into reasoning when completion identifies commentary", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-1\"}}}\n",
    });
    state = beginAgentTurn(state, "agent-1", "inspect", 3);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: [
        JSON.stringify({ id: 3, result: { turn: { id: "turn-1" } } }),
        JSON.stringify({
          method: "item/agentMessage/delta",
          params: { itemId: "comment-1", turnId: "turn-1", delta: "Checking" },
        }),
        JSON.stringify({
          method: "item/completed",
          params: {
            turnId: "turn-1",
            item: {
              id: "comment-1",
              type: "agentMessage",
              text: "Checking files",
              phase: "commentary",
            },
          },
        }),
      ].join("\n") + "\n",
    });

    const protocol = state.sessionsById["agent-1"].protocol;
    expect(protocol.chatMessages).toHaveLength(1);
    expect(protocol.reasoningBlocks[0]).toMatchObject({
      turnId: "turn-1",
      text: "Checking files",
    });
  });

  it("keeps the turn stopping until the server confirms completion", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = beginAgentTurn(state, "agent-1", "long task", 3);
    state = {
      ...state,
      sessionsById: {
        ...state.sessionsById,
        "agent-1": {
          ...state.sessionsById["agent-1"],
          protocol: {
            ...state.sessionsById["agent-1"].protocol,
            threadId: "thread-1",
            activeTurnId: "turn-1",
          },
        },
      },
    };
    state = beginAgentTurnInterrupt(state, "agent-1", 4);

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "turnStopping",
      interruptRequestId: 4,
      activeTurnId: "turn-1",
    });
  });

  it("keeps the remote failure reason on the failed turn reasoning block", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-1\"}}}\n",
    });
    state = beginAgentTurn(state, "agent-1", "fail please", 3);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: [
        JSON.stringify({ id: 3, result: { turn: { id: "turn-failed" } } }),
        JSON.stringify({
          method: "turn/failed",
          params: {
            turn: {
              id: "turn-failed",
              error: { message: "Model context window exceeded" },
            },
          },
        }),
      ].join("\n") + "\n",
    });

    const protocol = state.sessionsById["agent-1"].protocol;
    expect(protocol).toMatchObject({
      status: "failed",
      message: "Model context window exceeded",
      turnError: "Model context window exceeded",
      activeTurnRequestId: 0,
    });
    expect(protocol.reasoningBlocks).toHaveLength(1);
    expect(protocol.reasoningBlocks[0]).toMatchObject({
      turnId: "turn-failed",
      status: "failed",
      error: "Model context window exceeded",
    });
    expect(protocol.reasoningBlocks[0].endedAt).toEqual(expect.any(Number));
  });

  it("tracks Codex tool events as structured chat messages", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-1\"}}}\n",
    });
    state = beginAgentTurn(state, "agent-1", "run tests", 3);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: [
        JSON.stringify({
          method: "item/started",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            item: {
              id: "cmd-1",
              type: "commandExecution",
              command: "npm test",
              cwd: "/work",
              status: "inProgress",
              aggregatedOutput: null,
              exitCode: null,
              durationMs: null,
            },
          },
        }),
        JSON.stringify({
          method: "item/commandExecution/outputDelta",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            itemId: "cmd-1",
            delta: "one\n",
          },
        }),
        JSON.stringify({
          method: "item/commandExecution/outputDelta",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            itemId: "cmd-1",
            delta: "two\n",
          },
        }),
        JSON.stringify({
          method: "item/completed",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            item: {
              id: "cmd-1",
              type: "commandExecution",
              command: "npm test",
              cwd: "/work",
              status: "completed",
              aggregatedOutput: null,
              exitCode: 0,
              durationMs: 80,
            },
          },
        }),
        JSON.stringify({
          method: "turn/diff/updated",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            diff: "diff --git a/a b/a\n-old\n+new\n",
          },
        }),
      ].join("\n") + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol.chatMessages).toMatchObject([
      {
        role: "user",
        text: "run tests",
      },
      {
        role: "tool",
        text: "npm test",
        status: "complete",
        tool: {
          itemId: "cmd-1",
          kind: "command",
          title: "npm test",
          subtitle: "/work - exit 0 - 80 ms",
          body: "one\ntwo\n",
          language: "text",
        },
      },
      {
        role: "tool",
        text: "Edited 1 file",
        status: "streaming",
        tool: {
          itemId: "turn-diff:turn-1",
          kind: "diff",
          title: "Edited 1 file",
          subtitle: "+1 -1",
          body: "diff --git a/a b/a\n-old\n+new\n",
          language: "diff",
          changes: [
            {
              path: "a",
              additions: 1,
              deletions: 1,
            },
          ],
        },
      },
    ]);
  });

  it("keeps final Codex file changes visible after turn completion", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-1\"}}}\n",
    });
    state = beginAgentTurn(state, "agent-1", "edit files", 3);
    const changes = [
      {
        path: "src/a.ts",
        kind: "update",
        diff: "@@\n-old\n+new\n",
      },
      {
        path: "src/b.ts",
        kind: "add",
        diff: "+hello\n",
      },
    ];
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: [
        JSON.stringify({
          method: "turn/diff/updated",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            diff: "diff --git a/src/a.ts b/src/a.ts\n-old\n+new\n",
          },
        }),
        JSON.stringify({
          method: "item/fileChange/patchUpdated",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            itemId: "patch-1",
            changes,
          },
        }),
        JSON.stringify({
          method: "turn/completed",
          params: {
            threadId: "thread-1",
            turn: {
              id: "turn-1",
              status: "completed",
              items: [
                {
                  id: "patch-1",
                  type: "fileChange",
                  status: "completed",
                  changes,
                },
              ],
            },
          },
        }),
      ].join("\n") + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol.chatMessages).toMatchObject([
      {
        role: "user",
        text: "edit files",
      },
      {
        role: "tool",
        text: "Edited 1 file",
        status: "streaming",
        tool: {
          itemId: "turn-diff:turn-1",
          kind: "diff",
          title: "Edited 1 file",
          subtitle: "+1 -1",
          body: "diff --git a/src/a.ts b/src/a.ts\n-old\n+new\n",
          language: "diff",
          changes: [
            {
              path: "src/a.ts",
              additions: 1,
              deletions: 1,
            },
          ],
        },
      },
      {
        role: "tool",
        text: "Edited 2 files",
        status: "complete",
        tool: {
          itemId: "patch-1",
          kind: "fileChange",
          title: "Edited 2 files",
          subtitle: "+2 -1",
          body: "@@\n-old\n+new\n+hello\n",
          language: "diff",
          changes: [
            {
              path: "src/a.ts",
              additions: 1,
              deletions: 1,
            },
            {
              path: "src/b.ts",
              additions: 1,
              deletions: 0,
            },
          ],
        },
      },
    ]);
  });

  it("records effective Codex thread settings from app-server responses", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: JSON.stringify({
        id: 2,
        result: {
          thread: { id: "thread-1" },
          model: "gpt-5.5",
          modelProvider: "tabcode",
          serviceTier: null,
          approvalPolicy: "on-request",
          approvalsReviewer: "auto_review",
          sandbox: {
            type: "workspaceWrite",
            writableRoots: ["/work"],
            networkAccess: true,
            excludeTmpdirEnvVar: false,
            excludeSlashTmp: false,
          },
          reasoningEffort: "high",
        },
      }) + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      threadId: "thread-1",
      effectiveThreadSettings: {
        model: "gpt-5.5",
        modelProvider: "tabcode",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
        networkAccess: true,
        reasoningEffort: "high",
      },
    });
  });

  it("opens and closes live Codex conversations without dropping their list entry", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;

    state = openAgentLiveConversation(state, "agent-1");
    expect(state.sessionsById["agent-1"]).toMatchObject({
      conversationView: "liveThread",
      hasLiveThreadEntry: true,
    });

    state = showAgentHistoryList(state, "agent-1");
    expect(state.sessionsById["agent-1"]).toMatchObject({
      conversationView: "historyList",
      hasLiveThreadEntry: true,
    });
  });

  it("loads remote Codex history lists without changing the active thread", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-current\"}}}\n",
    });
    state = beginAgentRemoteHistoryList(state, "agent-1", 4);

    expect(state.sessionsById["agent-1"].protocol.remoteHistory).toMatchObject({
      status: "loading",
      listRequestId: 4,
    });

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: "{\"id\":4,\"result\":{\"data\":[{\"id\":\"thread-old\",\"preview\":\"old work\",\"cwd\":\"/work\",\"createdAt\":1,\"updatedAt\":2,\"recencyAt\":3,\"ephemeral\":false,\"status\":{\"type\":\"idle\"}}],\"nextCursor\":null}}\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      threadId: "thread-current",
      remoteHistory: {
        status: "ready",
        message: "1 remote thread",
        nextCursor: null,
      },
    });
    expect(state.sessionsById["agent-1"].protocol.remoteHistory.threads[0]).toMatchObject({
      id: "thread-old",
      preview: "old work",
      cwd: "/work",
      statusType: "idle",
    });
  });

  it("loads Codex model lists without changing thread status", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-current\"}}}\n",
    });
    state = beginAgentModelList(state, "agent-1", 7);

    expect(state.sessionsById["agent-1"].protocol.modelList).toMatchObject({
      status: "loading",
      requestId: 7,
    });

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: JSON.stringify({
        id: 7,
        result: {
          data: [
            {
              id: "model-1",
              model: "gpt-5.5",
              displayName: "GPT-5.5",
              description: "Balanced",
              hidden: false,
              isDefault: true,
              defaultReasoningEffort: "high",
              supportedReasoningEfforts: [{ reasoningEffort: "high", description: "Deep" }],
            },
          ],
          nextCursor: null,
        },
      }) + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      threadId: "thread-current",
      modelList: {
        status: "ready",
        message: "1 model",
        models: [
          {
            model: "gpt-5.5",
            displayName: "GPT-5.5",
            isDefault: true,
          },
        ],
      },
    });
  });

  it("queues and resolves Codex approval requests", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: JSON.stringify({
        id: 11,
        method: "item/fileChange/requestApproval",
        params: {
          threadId: "thread-1",
          turnId: "turn-1",
          itemId: "item-1",
          startedAtMs: 1000,
          reason: "write outside workspace",
          grantRoot: "/work/out",
        },
      }) + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol.pendingApprovals).toMatchObject([
      {
        requestId: "11",
        kind: "fileChange",
        subject: "/work/out",
      },
    ]);

    state = resolveAgentApprovalRequest(state, "agent-1", "11");

    expect(state.sessionsById["agent-1"].protocol.pendingApprovals).toEqual([]);
  });

  it("reads paginated remote Codex history turns without resuming them", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-current\"}}}\n",
    });
    state = beginAgentRemoteHistoryList(state, "agent-1", 4);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: "{\"id\":4,\"result\":{\"data\":[{\"id\":\"thread-old\",\"preview\":\"old work\",\"cwd\":\"/work\",\"createdAt\":1,\"updatedAt\":2,\"recencyAt\":3,\"ephemeral\":false,\"status\":{\"type\":\"idle\"}}],\"nextCursor\":null}}\n",
    });
    state = beginAgentRemoteHistoryTurnsList(state, "agent-1", "thread-old", 5);

    expect(state.sessionsById["agent-1"].protocol.remoteHistory.selected).toMatchObject({
      status: "loading",
      threadId: "thread-old",
      readRequestId: 5,
      readMode: "turns",
      thread: {
        id: "thread-old",
        preview: "old work",
      },
    });

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 3,
      stream: "stdout",
      data: JSON.stringify({
        id: 5,
        result: {
          data: [
            {
              id: "turn-new",
              items: [
                { id: "item-agent", type: "agentMessage", text: "hello" },
              ],
            },
            {
              id: "turn-old",
              items: [
                { id: "item-user", type: "userMessage", text: "hi" },
              ],
            },
          ],
          nextCursor: "older",
          backwardsCursor: "newer",
        },
      }) + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      threadId: "thread-current",
      remoteHistory: {
        selected: {
          status: "ready",
          message: "2 recent messages",
          threadId: "thread-old",
          nextCursor: "older",
          backwardsCursor: "newer",
          messages: [
            {
              role: "user",
              text: "hi",
            },
            {
              role: "assistant",
              text: "hello",
            },
          ],
        },
      },
    });
  });

  it("keeps file change cards from remote Codex history turns", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-current\"}}}\n",
    });
    state = beginAgentRemoteHistoryTurnsList(state, "agent-1", "thread-old", 5);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: JSON.stringify({
        id: 5,
        result: {
          data: [
            {
              id: "turn-1",
              items: [
                { id: "item-user", type: "userMessage", text: "edit" },
                {
                  id: "patch-1",
                  type: "fileChange",
                  status: "completed",
                  changes: [
                    {
                      path: "src/app.ts",
                      kind: { type: "update", move_path: null },
                      diff: "@@\n-old\n+new\n",
                    },
                  ],
                },
                { id: "item-agent", type: "agentMessage", text: "done" },
              ],
            },
          ],
          nextCursor: null,
          backwardsCursor: null,
        },
      }) + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol.remoteHistory.selected.messages)
      .toMatchObject([
        {
          role: "user",
          text: "edit",
        },
        {
          role: "tool",
          text: "Edited 1 file",
          tool: {
            itemId: "patch-1",
            kind: "fileChange",
            title: "Edited 1 file",
            subtitle: "+1 -1",
            body: "@@\n-old\n+new\n",
            changes: [
              {
                path: "src/app.ts",
                additions: 1,
                deletions: 1,
              },
            ],
          },
        },
        {
          role: "assistant",
          text: "done",
        },
      ]);
  });

  it("promotes selected remote history into the live thread before resuming", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-current\"}}}\n",
    });
    state = beginAgentRemoteHistoryList(state, "agent-1", 4);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: "{\"id\":4,\"result\":{\"data\":[{\"id\":\"thread-old\",\"preview\":\"old work\",\"cwd\":\"/work\",\"createdAt\":1,\"updatedAt\":2,\"recencyAt\":3,\"ephemeral\":false,\"status\":{\"type\":\"idle\"}}],\"nextCursor\":null}}\n",
    });
    state = beginAgentRemoteHistoryTurnsList(state, "agent-1", "thread-old", 5);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 3,
      stream: "stdout",
      data: JSON.stringify({
        id: 5,
        result: {
          data: [
            {
              id: "turn-new",
              items: [
                {
                  id: "item-commentary",
                  type: "agentMessage",
                  text: "checking history",
                  phase: "commentary",
                },
                {
                  id: "item-agent",
                  type: "agentMessage",
                  text: "hello",
                  phase: "final_answer",
                },
              ],
            },
            {
              id: "turn-old",
              items: [
                { id: "item-user", type: "userMessage", text: "hi" },
              ],
            },
          ],
          nextCursor: null,
          backwardsCursor: null,
        },
      }) + "\n",
    });

    state = beginAgentHistoryThreadResume(state, "agent-1", "thread-old", "continue", 6);

    expect(state.sessionsById["agent-1"]).toMatchObject({
      conversationView: "liveThread",
      hasLiveThreadEntry: true,
      protocol: {
        status: "startingThread",
        message: "Resuming Codex thread",
        threadId: "thread-old",
        threadResumeRequestId: 6,
        pendingResumeTurn: {
          status: "resuming",
          threadId: "thread-old",
          text: "continue",
          resumeRequestId: 6,
        },
        remoteHistory: {
          selected: {
            status: "idle",
          },
        },
        chatMessages: [
          {
            role: "user",
            text: "hi",
            status: "complete",
          },
          {
            role: "assistant",
            text: "hello",
            status: "complete",
          },
          {
            role: "user",
            text: "continue",
            status: "complete",
          },
        ],
        reasoningBlocks: [
          {
            turnId: "turn-new",
            text: "checking history",
            status: "complete",
          },
        ],
      },
    });

    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 4,
      stream: "stdout",
      data: JSON.stringify({
        id: 6,
        result: {
          thread: { id: "thread-old" },
          model: "gpt-5.5",
          modelProvider: "tabcode",
          approvalPolicy: "on-request",
          approvalsReviewer: "auto_review",
          sandbox: "workspace-write",
          reasoningEffort: "high",
        },
      }) + "\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      threadId: "thread-old",
      threadResumeRequestId: 0,
      pendingResumeTurn: {
        status: "readyToSend",
        threadId: "thread-old",
        text: "continue",
        resumeRequestId: 6,
      },
      effectiveThreadSettings: {
        model: "gpt-5.5",
        modelProvider: "tabcode",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
      },
    });

    state = beginAgentPendingResumeTurn(state, "agent-1", 7);

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "turnRunning",
      message: "Codex is responding",
      threadId: "thread-old",
      activeTurnRequestId: 7,
      pendingResumeTurn: null,
    });
    expect(state.sessionsById["agent-1"].protocol.chatMessages.map((message) => message.text))
      .toEqual(["hi", "hello", "continue"]);
    expect(state.sessionsById["agent-1"].protocol.reasoningBlocks).toMatchObject([
      {
        turnId: "turn-new",
        text: "checking history",
        status: "complete",
      },
    ]);
  });

  it("continues selected history directly when it is already the active thread", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-current\"}}}\n",
    });
    state = beginAgentRemoteHistoryTurnsList(state, "agent-1", "thread-current", 5);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: JSON.stringify({
        id: 5,
        result: {
          data: [
            {
              id: "turn-old",
              items: [
                { id: "item-user", type: "userMessage", text: "hi" },
              ],
            },
          ],
          nextCursor: null,
          backwardsCursor: null,
        },
      }) + "\n",
    });

    state = beginAgentHistoryThreadTurn(state, "agent-1", "thread-current", "again", 6);

    expect(state.sessionsById["agent-1"]).toMatchObject({
      conversationView: "liveThread",
      protocol: {
        status: "turnRunning",
        threadId: "thread-current",
        activeTurnRequestId: 6,
        threadResumeRequestId: 0,
        pendingResumeTurn: null,
        remoteHistory: {
          selected: {
            status: "idle",
          },
        },
      },
    });
    expect(state.sessionsById["agent-1"].protocol.chatMessages.map((message) => message.text))
      .toEqual(["hi", "again"]);
  });

  it("clears pending history resume prompts when resume fails", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-current\"}}}\n",
    });
    state = beginAgentHistoryThreadResume(state, "agent-1", "thread-old", "continue", 6);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: "{\"id\":6,\"error\":{\"code\":-32602,\"message\":\"resume failed\"}}\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "failed",
      message: "resume failed",
      threadResumeRequestId: 0,
      pendingResumeTurn: null,
    });
  });

  it("keeps remote Codex history turn list errors local to history state", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = markAgentProtocolThreadStarting(state, "agent-1", 2);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":2,\"result\":{\"thread\":{\"id\":\"thread-current\"}}}\n",
    });
    state = beginAgentRemoteHistoryTurnsList(state, "agent-1", "thread-old", 5);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 2,
      stream: "stdout",
      data: "{\"id\":5,\"error\":{\"code\":-32602,\"message\":\"bad history request\"}}\n",
    });

    expect(state.sessionsById["agent-1"].protocol).toMatchObject({
      status: "threadReady",
      threadId: "thread-current",
      remoteHistory: {
        selected: {
          status: "failed",
          message: "bad history request",
          threadId: "thread-old",
        },
      },
    });
  });

  it("clears remote Codex history selection while preserving the loaded list", () => {
    let state = createAgentWorkspaceSession(createAgentWorkspaceState(), connection, "/work").state;
    state = resolveAgentSessionStarted(state, "agent-1", {
      agentId: "backend-1",
      connectionId: "conn-1",
      hostAlias: "dev",
      cwd: "/work",
      phase: "running",
      message: "Codex app-server running",
    });
    state = beginAgentRemoteHistoryList(state, "agent-1", 4);
    state = appendAgentSessionOutput(state, {
      agentId: "backend-1",
      serial: 1,
      stream: "stdout",
      data: "{\"id\":4,\"result\":{\"data\":[{\"id\":\"thread-old\",\"preview\":\"old work\",\"cwd\":\"/work\",\"createdAt\":1,\"updatedAt\":2,\"recencyAt\":3,\"ephemeral\":false,\"status\":{\"type\":\"idle\"}}],\"nextCursor\":null}}\n",
    });
    state = beginAgentRemoteHistoryTurnsList(state, "agent-1", "thread-old", 5);
    state = clearAgentRemoteHistorySelection(state, "agent-1");

    expect(state.sessionsById["agent-1"].protocol.remoteHistory.threads).toHaveLength(1);
    expect(state.sessionsById["agent-1"].protocol.remoteHistory.selected).toMatchObject({
      status: "idle",
      threadId: "",
      messages: [],
    });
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
      source: "path",
      version: "codex 1.2.3",
      appServerSupported: true,
      error: null,
    });

    expect(state.discovery).toMatchObject({
      status: "ready",
      found: true,
      path: "/home/zzy/.local/bin/codex",
      source: "path",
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
      source: "path",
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
      source: "path",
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

    const unavailable = beginAgentDiscovery(state, connection);
    state = resolveAgentDiscoverySuccess(unavailable.state, unavailable.request, {
      found: true,
      path: "/usr/bin/codex",
      source: "path",
      version: "codex 0.1.0",
      appServerSupported: false,
      error: "codex app-server unavailable",
    });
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
