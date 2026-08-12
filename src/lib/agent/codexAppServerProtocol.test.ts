import { describe, expect, it } from "vitest";
import {
  codexAgentFinalTextFromMessage,
  codexAgentMessagePhaseFromMessage,
  codexAgentTextDeltaFromMessage,
  codexReasoningEventFromMessage,
  codexApprovalRequestFromMessage,
  codexErrorMessageFromMessage,
  codexModelListFromMessage,
  codexThreadActivityFromMessage,
  codexThreadIdFromMessage,
  codexThreadListFromMessage,
  codexThreadReadFromMessage,
  codexThreadRuntimeSettingsFromMessage,
  codexThreadTurnsListFromMessage,
  codexTokenUsageFromMessage,
  codexToolEventFromMessage,
  codexToolEventsFromMessage,
  codexTurnIdFromMessage,
  isCodexTurnInterruptedMessage,
  codexThreadStartSettingsForProfile,
  createCodexApprovalResponse,
  createCodexInitializedNotification,
  createCodexInitializeRequest,
  createCodexModelListRequest,
  createCodexThreadListRequest,
  createCodexThreadForkRequest,
  createCodexThreadRollbackRequest,
  createCodexThreadReadRequest,
  createCodexThreadResumeRequest,
  createCodexThreadStartRequest,
  createCodexThreadTurnsListRequest,
  createCodexTurnStartRequest,
  createCodexTurnInterruptRequest,
  encodeCodexRpcMessage,
  isCodexTurnCompletedMessage,
  parseCodexRpcStream,
  summarizeCodexOutboundMessage,
} from "./codexAppServerProtocol";

describe("codexAppServerProtocol", () => {
  it("builds newline delimited initialize messages", () => {
    expect(encodeCodexRpcMessage(createCodexInitializeRequest(1, "0.1.0"))).toBe(
      "{\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"vcode\",\"title\":\"vcode\",\"version\":\"0.1.0\"},\"capabilities\":{\"requestAttestation\":false,\"experimentalApi\":true}}}\n",
    );
    expect(encodeCodexRpcMessage(createCodexInitializedNotification())).toBe(
      "{\"method\":\"initialized\",\"params\":{}}\n",
    );
  });

  it("starts persistent workspace-write threads in the requested cwd", () => {
    const request = createCodexThreadStartRequest(2, "/work/project");

    expect(request).toEqual({
      id: 2,
      method: "thread/start",
      params: {
        cwd: "/work/project",
        ephemeral: false,
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
        model: "gpt-5.5",
        config: {
          model_reasoning_effort: "high",
        },
        personality: "pragmatic",
        serviceName: "vcode",
      },
    });
  });

  it("maps approval profiles to Codex app-server thread settings", () => {
    expect(createCodexThreadStartRequest(2, "/work", codexThreadStartSettingsForProfile("ask")))
      .toMatchObject({
        params: {
          approvalPolicy: "untrusted",
          approvalsReviewer: "user",
          sandbox: "workspace-write",
          model: "gpt-5.5",
          config: {
            model_reasoning_effort: "high",
          },
          ephemeral: false,
        },
      });

    expect(createCodexThreadStartRequest(3, "/work", codexThreadStartSettingsForProfile("full")))
      .toMatchObject({
        params: {
          approvalPolicy: "never",
          approvalsReviewer: "user",
          sandbox: "danger-full-access",
          model: "gpt-5.5",
          config: {
            model_reasoning_effort: "high",
          },
          ephemeral: false,
        },
      });
  });

  it("allows overriding Codex model and reasoning effort", () => {
    expect(
      createCodexThreadStartRequest(
        7,
        "/work",
        codexThreadStartSettingsForProfile("approve", {
          model: "",
          reasoningEffort: "ultra",
        }),
      ),
    ).toEqual({
      id: 7,
      method: "thread/start",
      params: {
        cwd: "/work",
        ephemeral: false,
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
        personality: "pragmatic",
        serviceName: "vcode",
        config: {
          model_reasoning_effort: "ultra",
        },
      },
    });
  });

  it("forks a thread before the edited turn with the active settings", () => {
    expect(
      createCodexThreadForkRequest(
        8,
        "thread-original",
        codexThreadStartSettingsForProfile("approve", {
          model: "gpt-5.5",
          reasoningEffort: "medium",
        }),
        { beforeTurnId: "turn-edited" },
      ),
    ).toEqual({
      id: 8,
      method: "thread/fork",
      params: {
        threadId: "thread-original",
        beforeTurnId: "turn-edited",
        excludeTurns: true,
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
        model: "gpt-5.5",
        personality: "pragmatic",
        config: {
          model_reasoning_effort: "medium",
        },
      },
    });
  });

  it("rolls back one completed turn on the same thread", () => {
    expect(createCodexThreadRollbackRequest(9, "thread-current")).toEqual({
      id: 9,
      method: "thread/rollback",
      params: {
        threadId: "thread-current",
        numTurns: 1,
      },
    });
  });

  it("omits dot cwd because the remote process is already started there", () => {
    expect(createCodexThreadStartRequest(2, ".")).toEqual({
      id: 2,
      method: "thread/start",
      params: {
        ephemeral: false,
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandbox: "workspace-write",
        model: "gpt-5.5",
        config: {
          model_reasoning_effort: "high",
        },
        personality: "pragmatic",
        serviceName: "vcode",
      },
    });
  });

  it("builds remote Codex history list requests", () => {
    expect(createCodexThreadListRequest(3)).toEqual({
      id: 3,
      method: "thread/list",
      params: {
        cursor: null,
        limit: 25,
        sortKey: "recency_at",
        sortDirection: "desc",
        archived: false,
        modelProviders: [],
      },
    });
  });

  it("builds remote Codex thread read requests with turns", () => {
    expect(createCodexThreadReadRequest(4, "thread-1")).toEqual({
      id: 4,
      method: "thread/read",
      params: {
        threadId: "thread-1",
        includeTurns: true,
      },
    });
  });

  it("builds paginated remote Codex turn list requests", () => {
    expect(createCodexThreadTurnsListRequest(5, "thread-1")).toEqual({
      id: 5,
      method: "thread/turns/list",
      params: {
        threadId: "thread-1",
        cursor: null,
        limit: 20,
        sortDirection: "desc",
        itemsView: "summary",
      },
    });
  });

  it("builds remote Codex thread resume requests", () => {
    expect(
      createCodexThreadResumeRequest(
        6,
        "thread-1",
        codexThreadStartSettingsForProfile("ask", {
          model: "gpt-5.5-codex",
          reasoningEffort: "medium",
        }),
      ),
    ).toEqual({
      id: 6,
      method: "thread/resume",
      params: {
        threadId: "thread-1",
        excludeTurns: true,
        approvalPolicy: "untrusted",
        approvalsReviewer: "user",
        sandbox: "workspace-write",
        model: "gpt-5.5-codex",
        personality: "pragmatic",
        config: {
          model_reasoning_effort: "medium",
        },
        initialTurnsPage: {
          limit: 20,
          sortDirection: "desc",
          itemsView: "summary",
        },
      },
    });
  });

  it("builds Codex model list requests", () => {
    expect(createCodexModelListRequest(8)).toEqual({
      id: 8,
      method: "model/list",
      params: {
        cursor: null,
        limit: 50,
        includeHidden: false,
      },
    });
  });

  it("starts turns with text input on an existing thread", () => {
    expect(
      createCodexTurnStartRequest(
        3,
        "thread-1",
        "hello",
        codexThreadStartSettingsForProfile("approve", {
          model: "gpt-5.5",
          reasoningEffort: "medium",
        }),
      ),
    ).toEqual({
      id: 3,
      method: "turn/start",
      params: {
        threadId: "thread-1",
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        model: "gpt-5.5",
        effort: "medium",
        input: [
          {
            type: "text",
            text: "hello",
          },
        ],
      },
    });
  });

  it("parses newline delimited JSON-RPC across chunks", () => {
    const first = parseCodexRpcStream("", "{\"id\":1,\"result\":{\"userAgent\":\"codex\"}}\n{\"id\":");
    const second = parseCodexRpcStream(first.pending, "2,\"result\":{\"thread\":{\"id\":\"t-1\"}}}\n");

    expect(first.messages).toHaveLength(1);
    expect(first.pending).toBe("{\"id\":");
    expect(first.messages[0]).toMatchObject({
      kind: "response",
      id: 1,
      summary: "response #1",
    });
    expect(second.messages).toHaveLength(1);
    expect(codexThreadIdFromMessage(second.messages[0])).toBe("t-1");
  });

  it("summarizes outbound requests and inbound errors", () => {
    const outbound = summarizeCodexOutboundMessage({
      id: "abc",
      method: "thread/start",
      params: {},
    });
    const inbound = parseCodexRpcStream(
      "",
      "{\"id\":\"abc\",\"error\":{\"code\":-32602,\"message\":\"bad cwd\"}}\n",
    ).messages[0];

    expect(outbound.summary).toBe("thread/start #abc");
    expect(inbound.summary).toBe("response #abc: bad cwd");
    expect(codexErrorMessageFromMessage(inbound)).toBe("bad cwd");
  });

  it("extracts turn ids and assistant text events", () => {
    const messages = parseCodexRpcStream(
      "",
      [
        "{\"id\":3,\"result\":{\"turn\":{\"id\":\"turn-1\"}}}",
        "{\"method\":\"turn/started\",\"params\":{\"turn\":{\"id\":\"turn-1\"}}}",
        "{\"method\":\"item/agentMessage/delta\",\"params\":{\"itemId\":\"item-1\",\"delta\":\"hel\"}}",
        "{\"method\":\"item/agentMessage/delta\",\"params\":{\"itemId\":\"item-1\",\"delta\":\"lo\"}}",
        "{\"method\":\"item/completed\",\"params\":{\"item\":{\"id\":\"item-1\",\"type\":\"agentMessage\",\"text\":\"hello\"}}}",
        "{\"method\":\"turn/completed\",\"params\":{\"turn\":{\"id\":\"turn-1\"}}}",
      ].join("\n") + "\n",
    ).messages;

    expect(codexTurnIdFromMessage(messages[0])).toBe("turn-1");
    expect(codexTurnIdFromMessage(messages[1])).toBe("turn-1");
    expect(codexAgentTextDeltaFromMessage(messages[2])).toEqual({
      itemId: "item-1",
      turnId: "",
      phase: "unknown",
      text: "hel",
    });
    expect(codexAgentTextDeltaFromMessage(messages[3])).toEqual({
      itemId: "item-1",
      turnId: "",
      phase: "unknown",
      text: "lo",
    });
    expect(codexAgentFinalTextFromMessage(messages[4])).toEqual({
      itemId: "item-1",
      turnId: "",
      phase: "unknown",
      text: "hello",
    });
    expect(isCodexTurnCompletedMessage(messages[5])).toBe(true);
  });

  it("extracts assistant commentary and final-answer phases from thread items", () => {
    const messages = parseCodexRpcStream(
      "",
      [
        JSON.stringify({
          method: "item/started",
          params: {
            turnId: "turn-1",
            item: { id: "comment-1", type: "agentMessage", text: "", phase: "commentary" },
          },
        }),
        JSON.stringify({
          method: "item/completed",
          params: {
            turnId: "turn-1",
            item: {
              id: "answer-1",
              type: "agentMessage",
              text: "done",
              phase: "final_answer",
            },
          },
        }),
      ].join("\n") + "\n",
    ).messages;

    expect(codexAgentMessagePhaseFromMessage(messages[0])).toEqual({
      itemId: "comment-1",
      turnId: "turn-1",
      phase: "commentary",
    });
    expect(codexAgentFinalTextFromMessage(messages[1])).toEqual({
      itemId: "answer-1",
      turnId: "turn-1",
      phase: "final_answer",
      text: "done",
    });
  });

  it("extracts reasoning deltas and completed reasoning items", () => {
    const messages = parseCodexRpcStream(
      "",
      [
        JSON.stringify({
          method: "item/reasoning/summaryTextDelta",
          params: { itemId: "reason-1", turnId: "turn-1", delta: "Inspecting files" },
        }),
        JSON.stringify({
          method: "item/completed",
          params: {
            turnId: "turn-1",
            item: { id: "reason-1", type: "reasoning", summary: [{ type: "summary_text", text: "Inspecting files carefully" }] },
          },
        }),
        JSON.stringify({
          method: "turn/completed",
          params: { turn: { id: "turn-1", status: "interrupted" } },
        }),
      ].join("\n") + "\n",
    ).messages;

    expect(codexReasoningEventFromMessage(messages[0])).toEqual({
      itemId: "reason-1",
      turnId: "turn-1",
      text: "Inspecting files",
      status: "running",
      mode: "append",
    });
    expect(codexReasoningEventFromMessage(messages[1])).toMatchObject({
      itemId: "reason-1",
      text: "Inspecting files carefully",
      status: "complete",
      mode: "replace",
    });
    expect(isCodexTurnInterruptedMessage(messages[2])).toBe(true);

    const compaction = parseCodexRpcStream(
      "",
      JSON.stringify({
        method: "item/completed",
        params: {
          turnId: "turn-1",
          item: { id: "compact-1", type: "contextCompaction", status: "completed" },
        },
      }) + "\n",
    ).messages[0];
    expect(codexToolEventFromMessage(compaction)).toMatchObject({
      itemId: "compact-1",
      kind: "contextCompaction",
      title: "Context automatically compacted",
      status: "complete",
    });
  });

  it("creates an interrupt request for the active turn", () => {
    expect(createCodexTurnInterruptRequest(8, "thread-1", "turn-1")).toEqual({
      id: 8,
      method: "turn/interrupt",
      params: { threadId: "thread-1", turnId: "turn-1" },
    });
  });

  it("extracts structured command, file change, and diff events", () => {
    const messages = parseCodexRpcStream(
      "",
      [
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
            delta: "ok\n",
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
              aggregatedOutput: "ok\n",
              exitCode: 0,
              durationMs: 42,
            },
          },
        }),
        JSON.stringify({
          method: "item/completed",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            item: {
              id: "patch-1",
              type: "fileChange",
              status: "completed",
              changes: [
                {
                  path: "src/app.ts",
                  kind: "update",
                  diff: "@@\n-old\n+new\n",
                },
              ],
            },
          },
        }),
        JSON.stringify({
          method: "turn/diff/updated",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            diff: "diff --git a/a b/a\n+added\n",
          },
        }),
      ].join("\n") + "\n",
    ).messages;

    expect(codexToolEventFromMessage(messages[0])).toMatchObject({
      itemId: "cmd-1",
      kind: "command",
      title: "npm test",
      subtitle: "/work",
      status: "running",
      body: "",
      mode: "start",
    });
    expect(codexToolEventFromMessage(messages[1])).toMatchObject({
      itemId: "cmd-1",
      kind: "command",
      title: "Command output",
      status: "running",
      body: "ok\n",
      mode: "append",
    });
    expect(codexToolEventFromMessage(messages[2])).toMatchObject({
      itemId: "cmd-1",
      status: "complete",
      subtitle: "/work - exit 0 - 42 ms",
      body: "ok\n",
      mode: "replace",
    });
    expect(codexToolEventFromMessage(messages[3])).toMatchObject({
      itemId: "patch-1",
      kind: "fileChange",
      title: "Edited 1 file",
      subtitle: "+1 -1",
      status: "complete",
      body: "@@\n-old\n+new\n",
      language: "diff",
      changes: [
        {
          path: "src/app.ts",
          kind: "update",
          additions: 1,
          deletions: 1,
        },
      ],
    });
    expect(codexToolEventFromMessage(messages[4])).toMatchObject({
      itemId: "turn-diff:turn-1",
      kind: "diff",
      title: "Edited 1 file",
      subtitle: "+1 -0",
      status: "running",
      body: "diff --git a/a b/a\n+added\n",
      language: "diff",
      changes: [
        {
          path: "a",
          additions: 1,
          deletions: 0,
        },
      ],
      mode: "replace",
    });
  });

  it("extracts patchUpdated and final turn file changes", () => {
    const messages = parseCodexRpcStream(
      "",
      [
        JSON.stringify({
          method: "item/fileChange/patchUpdated",
          params: {
            threadId: "thread-1",
            turnId: "turn-1",
            itemId: "patch-1",
            changes: [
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
            ],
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
                  id: "patch-2",
                  type: "fileChange",
                  status: "completed",
                  changes: [
                    {
                      path: "src/final.ts",
                      kind: "update",
                      diff: "@@\n-before\n+after\n",
                    },
                  ],
                },
              ],
            },
          },
        }),
      ].join("\n") + "\n",
    ).messages;

    expect(codexToolEventFromMessage(messages[0])).toMatchObject({
      itemId: "patch-1",
      kind: "fileChange",
      title: "Edited 2 files",
      subtitle: "+2 -1",
      status: "running",
      body: "@@\n-old\n+new\n+hello\n",
      language: "diff",
      mode: "replace",
      changes: [
        {
          path: "src/a.ts",
          kind: "update",
          additions: 1,
          deletions: 1,
        },
        {
          path: "src/b.ts",
          kind: "add",
          additions: 1,
          deletions: 0,
        },
      ],
    });

    expect(codexToolEventsFromMessage(messages[1])).toMatchObject([
      {
        itemId: "patch-2",
        kind: "fileChange",
        title: "Edited 1 file",
        subtitle: "+1 -1",
        status: "complete",
        body: "@@\n-before\n+after\n",
        changes: [
          {
            path: "src/final.ts",
            additions: 1,
            deletions: 1,
          },
        ],
      },
    ]);
  });

  it("extracts file changes from full remote history turns", () => {
    const messages = parseCodexRpcStream(
      "",
      JSON.stringify({
        id: 9,
        result: {
          data: [
            {
              id: "turn-1",
              items: [
                {
                  id: "user-1",
                  type: "userMessage",
                  text: "change it",
                },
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
                {
                  id: "agent-1",
                  type: "agentMessage",
                  text: "done",
                },
              ],
            },
          ],
          nextCursor: null,
          backwardsCursor: null,
        },
      }) + "\n",
    ).messages;

    expect(codexThreadTurnsListFromMessage(messages[0], { sortDirection: "asc" }))
      .toMatchObject({
        messages: [
          {
            role: "user",
            text: "change it",
          },
          {
            role: "tool",
            text: "Edited 1 file",
            tool: {
              itemId: "patch-1",
              turnId: "turn-1",
              kind: "fileChange",
              title: "Edited 1 file",
              subtitle: "+1 -1",
              body: "@@\n-old\n+new\n",
              changes: [
                {
                  path: "src/app.ts",
                  kind: "update",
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
        ],
      });
  });

  it("extracts thread activity and token usage events", () => {
    const messages = parseCodexRpcStream(
      "",
      [
        "{\"method\":\"thread/status/changed\",\"params\":{\"threadId\":\"thread-1\",\"status\":{\"type\":\"active\",\"activeFlags\":[\"thinking\"]}}}",
        "{\"method\":\"thread/tokenUsage/updated\",\"params\":{\"threadId\":\"thread-1\",\"tokenUsage\":{\"total\":{\"totalTokens\":9951,\"inputTokens\":9937,\"cachedInputTokens\":7552,\"outputTokens\":14,\"reasoningOutputTokens\":0},\"last\":{\"totalTokens\":9951},\"modelContextWindow\":258400}}}",
      ].join("\n") + "\n",
    ).messages;

    expect(codexThreadActivityFromMessage(messages[0])).toEqual({
      type: "active",
      activeFlags: ["thinking"],
    });
    expect(codexTokenUsageFromMessage(messages[1])).toEqual({
      totalTokens: 9951,
      inputTokens: 9937,
      cachedInputTokens: 7552,
      outputTokens: 14,
      reasoningOutputTokens: 0,
      modelContextWindow: 258400,
    });
  });

  it("extracts effective thread runtime settings from thread start responses", () => {
    const message = parseCodexRpcStream(
      "",
      JSON.stringify({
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
    ).messages[0];

    expect(codexThreadRuntimeSettingsFromMessage(message)).toEqual({
      model: "gpt-5.5",
      modelProvider: "tabcode",
      serviceTier: null,
      approvalPolicy: "on-request",
      approvalsReviewer: "auto_review",
      sandbox: "workspace-write",
      networkAccess: true,
      reasoningEffort: "high",
    });
  });

  it("extracts remote Codex thread history summaries", () => {
    const message = parseCodexRpcStream(
      "",
      "{\"id\":4,\"result\":{\"data\":[{\"id\":\"thread-1\",\"name\":\"Fix bug\",\"preview\":\"hello\",\"cwd\":\"/work\",\"modelProvider\":\"tabcode\",\"createdAt\":10,\"updatedAt\":20,\"recencyAt\":30,\"ephemeral\":false,\"status\":{\"type\":\"idle\"}}],\"nextCursor\":\"cursor-2\"}}\n",
    ).messages[0];

    expect(codexThreadListFromMessage(message)).toEqual({
      data: [
        {
          id: "thread-1",
          name: "Fix bug",
          preview: "hello",
          cwd: "/work",
          modelProvider: "tabcode",
          createdAt: 10,
          updatedAt: 20,
          recencyAt: 30,
          ephemeral: false,
          statusType: "idle",
        },
      ],
      nextCursor: "cursor-2",
    });
  });

  it("extracts Codex model list responses", () => {
    const message = parseCodexRpcStream(
      "",
      JSON.stringify({
        id: 8,
        result: {
          data: [
            {
              id: "model-1",
              model: "gpt-5.5",
              displayName: "GPT-5.5",
              description: "Balanced model",
              hidden: false,
              isDefault: true,
              defaultReasoningEffort: "high",
              supportedReasoningEfforts: [
                { reasoningEffort: "low", description: "Fast" },
                { reasoningEffort: "high", description: "Deep" },
              ],
            },
          ],
          nextCursor: null,
        },
      }) + "\n",
    ).messages[0];

    expect(codexModelListFromMessage(message)).toEqual({
      data: [
        {
          id: "model-1",
          model: "gpt-5.5",
          displayName: "GPT-5.5",
          description: "Balanced model",
          hidden: false,
          isDefault: true,
          defaultReasoningEffort: "high",
          supportedReasoningEfforts: ["low", "high"],
        },
      ],
      nextCursor: null,
    });
  });

  it("extracts Codex approval requests and creates responses", () => {
    const approval = codexApprovalRequestFromMessage(parseCodexRpcStream(
      "",
      JSON.stringify({
        id: 12,
        method: "item/commandExecution/requestApproval",
        params: {
          threadId: "thread-1",
          turnId: "turn-1",
          itemId: "item-1",
          startedAtMs: 1000,
          command: "npm install",
          cwd: "/work",
          reason: "needs network",
          availableDecisions: ["accept", "acceptForSession", "decline"],
          networkApprovalContext: {
            host: "registry.npmjs.org",
            protocol: "https",
          },
        },
      }) + "\n",
    ).messages[0]);

    expect(approval).toMatchObject({
      requestId: "12",
      rpcId: 12,
      method: "item/commandExecution/requestApproval",
      kind: "command",
      title: "Command Approval",
      subject: "npm install",
      cwd: "/work",
      canApproveForSession: true,
    });
    expect(approval?.details).toContain("Reason: needs network");
    expect(createCodexApprovalResponse(approval!, "approveForSession")).toEqual({
      id: 12,
      result: {
        decision: "acceptForSession",
      },
    });
    expect(createCodexApprovalResponse(approval!, "deny")).toEqual({
      id: 12,
      result: {
        decision: "decline",
      },
    });
  });

  it("creates permission approval responses with scope", () => {
    const approval = codexApprovalRequestFromMessage(parseCodexRpcStream(
      "",
      JSON.stringify({
        id: "perm-1",
        method: "item/permissions/requestApproval",
        params: {
          threadId: "thread-1",
          turnId: "turn-1",
          itemId: "item-1",
          environmentId: null,
          startedAtMs: 1000,
          cwd: "/work",
          reason: "enable network",
          permissions: {
            network: { enabled: true },
            fileSystem: null,
          },
        },
      }) + "\n",
    ).messages[0]);

    expect(approval).toMatchObject({
      requestId: "perm-1",
      kind: "permissions",
      subject: "Network",
      canApproveForSession: true,
    });
    expect(createCodexApprovalResponse(approval!, "approve")).toEqual({
      id: "perm-1",
      result: {
        permissions: {
          network: { enabled: true },
        },
        scope: "turn",
        strictAutoReview: false,
      },
    });
    expect(createCodexApprovalResponse(approval!, "deny")).toEqual({
      id: "perm-1",
      error: {
        code: -32000,
        message: "Denied by user",
      },
    });
  });

  it("extracts read-only remote Codex thread messages", () => {
    const message = parseCodexRpcStream(
      "",
      JSON.stringify({
        id: 5,
        result: {
          thread: {
            id: "thread-1",
            name: "Fix bug",
            preview: "hello",
            cwd: "/work",
            modelProvider: "tabcode",
            createdAt: 10,
            updatedAt: 20,
            recencyAt: 30,
            ephemeral: false,
            status: { type: "idle" },
            turns: [
              {
                id: "turn-1",
                items: [
                  {
                    id: "item-user",
                    type: "userMessage",
                    content: [{ type: "text", text: "hi" }],
                  },
                  {
                    id: "item-commentary",
                    type: "agentMessage",
                    text: "checking",
                    phase: "commentary",
                  },
                  {
                    id: "item-agent",
                    type: "agentMessage",
                    text: "hello",
                    phase: "final_answer",
                  },
                  {
                    id: "item-command",
                    type: "commandExecution",
                    text: "ignored",
                  },
                ],
              },
            ],
          },
        },
      }) + "\n",
    ).messages[0];

    expect(codexThreadReadFromMessage(message)).toEqual({
      thread: {
        id: "thread-1",
        name: "Fix bug",
        preview: "hello",
        cwd: "/work",
        modelProvider: "tabcode",
        createdAt: 10,
        updatedAt: 20,
        recencyAt: 30,
        ephemeral: false,
        statusType: "idle",
      },
      messages: [
        {
          messageId: "turn-1:item-user:user",
          role: "user",
          text: "hi",
          turnId: "turn-1",
          itemId: "item-user",
        },
        {
          messageId: "turn-1:item-commentary:assistant",
          role: "assistant",
          text: "checking",
          turnId: "turn-1",
          itemId: "item-commentary",
          phase: "commentary",
        },
        {
          messageId: "turn-1:item-agent:assistant",
          role: "assistant",
          text: "hello",
          turnId: "turn-1",
          itemId: "item-agent",
          phase: "final_answer",
        },
      ],
    });
  });

  it("extracts paginated remote Codex thread turn messages chronologically", () => {
    const message = parseCodexRpcStream(
      "",
      JSON.stringify({
        id: 6,
        result: {
          data: [
            {
              id: "turn-new",
              items: [
                { id: "item-agent-new", type: "agentMessage", text: "new answer" },
              ],
            },
            {
              id: "turn-old",
              items: [
                { id: "item-user-old", type: "userMessage", content: ["old question"] },
              ],
            },
          ],
          nextCursor: "older",
          backwardsCursor: "newer",
        },
      }) + "\n",
    ).messages[0];

    expect(codexThreadTurnsListFromMessage(message, { sortDirection: "desc" })).toEqual({
      messages: [
        {
          messageId: "turn-old:item-user-old:user",
          role: "user",
          text: "old question",
          turnId: "turn-old",
          itemId: "item-user-old",
        },
        {
          messageId: "turn-new:item-agent-new:assistant",
          role: "assistant",
          text: "new answer",
          turnId: "turn-new",
          itemId: "item-agent-new",
        },
      ],
      nextCursor: "older",
      backwardsCursor: "newer",
    });
  });

  it("keeps invalid lines visible for diagnostics", () => {
    const parsed = parseCodexRpcStream("", "hello\n").messages[0];

    expect(parsed.kind).toBe("invalid");
    expect(parsed.summary).toContain("Invalid JSON");
    expect(parsed.raw).toBe("hello");
  });
});
