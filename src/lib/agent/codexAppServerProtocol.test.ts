import { describe, expect, it } from "vitest";
import {
  codexErrorMessageFromMessage,
  codexThreadIdFromMessage,
  createCodexInitializedNotification,
  createCodexInitializeRequest,
  createCodexThreadStartRequest,
  encodeCodexRpcMessage,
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

  it("keeps invalid lines visible for diagnostics", () => {
    const parsed = parseCodexRpcStream("", "hello\n").messages[0];

    expect(parsed.kind).toBe("invalid");
    expect(parsed.summary).toContain("Invalid JSON");
    expect(parsed.raw).toBe("hello");
  });
});
