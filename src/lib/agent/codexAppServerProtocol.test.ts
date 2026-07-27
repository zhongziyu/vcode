import { describe, expect, it } from "vitest";
import {
  codexAgentFinalTextFromMessage,
  codexAgentTextDeltaFromMessage,
  codexErrorMessageFromMessage,
  codexThreadActivityFromMessage,
  codexThreadIdFromMessage,
  codexThreadListFromMessage,
  codexTokenUsageFromMessage,
  codexTurnIdFromMessage,
  createCodexInitializedNotification,
  createCodexInitializeRequest,
  createCodexThreadListRequest,
  createCodexThreadStartRequest,
  createCodexTurnStartRequest,
  encodeCodexRpcMessage,
  isCodexTurnCompletedMessage,
  parseCodexRpcStream,
  summarizeCodexOutboundMessage,
} from "./codexAppServerProtocol";

describe("codexAppServerProtocol", () => {
  it("builds newline delimited initialize messages", () => {
    expect(encodeCodexRpcMessage(createCodexInitializeRequest(1, "0.1.0"))).toBe(
      "{\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"vcode\",\"title\":\"vcode\",\"version\":\"0.1.0\"},\"capabilities\":{\"requestAttestation\":false}}}\n",
    );
    expect(encodeCodexRpcMessage(createCodexInitializedNotification())).toBe(
      "{\"method\":\"initialized\",\"params\":{}}\n",
    );
  });

  it("starts temporary read only threads in the requested cwd", () => {
    const request = createCodexThreadStartRequest(2, "/work/project");

    expect(request).toEqual({
      id: 2,
      method: "thread/start",
      params: {
        cwd: "/work/project",
        ephemeral: true,
        approvalPolicy: "never",
        sandbox: "read-only",
        personality: "pragmatic",
        serviceName: "vcode",
      },
    });
  });

  it("omits dot cwd because the remote process is already started there", () => {
    expect(createCodexThreadStartRequest(2, ".")).toEqual({
      id: 2,
      method: "thread/start",
      params: {
        ephemeral: true,
        approvalPolicy: "never",
        sandbox: "read-only",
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
      },
    });
  });

  it("starts turns with text input on an existing thread", () => {
    expect(createCodexTurnStartRequest(3, "thread-1", "hello")).toEqual({
      id: 3,
      method: "turn/start",
      params: {
        threadId: "thread-1",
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
      text: "hel",
    });
    expect(codexAgentTextDeltaFromMessage(messages[3])).toEqual({
      itemId: "item-1",
      text: "lo",
    });
    expect(codexAgentFinalTextFromMessage(messages[4])).toEqual({
      itemId: "item-1",
      text: "hello",
    });
    expect(isCodexTurnCompletedMessage(messages[5])).toBe(true);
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

  it("keeps invalid lines visible for diagnostics", () => {
    const parsed = parseCodexRpcStream("", "hello\n").messages[0];

    expect(parsed.kind).toBe("invalid");
    expect(parsed.summary).toContain("Invalid JSON");
    expect(parsed.raw).toBe("hello");
  });
});
