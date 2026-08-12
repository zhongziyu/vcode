import { describe, expect, it } from "vitest";
import {
  agentTranscriptActivitiesByTurn,
  agentTranscriptConversationBlocks,
  buildAgentTranscriptBlocks,
  type AgentTranscriptBlockMessage,
} from "./agentTranscriptBlocks";

function fileChangeMessage(
  messageId: string,
  turnId: string,
  path: string,
  status: AgentTranscriptBlockMessage["status"] = "complete",
): AgentTranscriptBlockMessage {
  return {
    messageId,
    role: "tool",
    text: "Edited 1 file",
    status,
    turnId,
    tool: {
      itemId: messageId,
      turnId,
      kind: "fileChange",
      title: "Edited 1 file",
      subtitle: "+1 -1",
      body: "@@\n-old\n+new\n",
      language: "diff",
      changes: [
        {
          path,
          kind: "update",
          additions: 1,
          deletions: 1,
          diff: "@@\n-old\n+new\n",
        },
      ],
    },
  };
}

function diffMessage(messageId: string, turnId: string): AgentTranscriptBlockMessage {
  return {
    messageId,
    role: "tool",
    text: "Edited 1 file",
    status: "streaming",
    turnId,
    tool: {
      itemId: `turn-diff:${turnId}`,
      turnId,
      kind: "diff",
      title: "Edited 1 file",
      subtitle: "+1 -0",
      body: "diff --git a/src/app.ts b/src/app.ts\n+draft\n",
      language: "diff",
      changes: [
        {
          path: "src/app.ts",
          kind: "update",
          additions: 1,
          deletions: 0,
          diff: "diff --git a/src/app.ts b/src/app.ts\n+draft\n",
        },
      ],
    },
  };
}

describe("agentTranscriptBlocks", () => {
  it("renders compact file changes in place and a merged diff after the completed turn", () => {
    const messages: AgentTranscriptBlockMessage[] = [
      {
        messageId: "user-1",
        role: "user",
        text: "change it",
        turnId: "turn-1",
      },
      fileChangeMessage("patch-1", "turn-1", "src/app.ts"),
      {
        messageId: "agent-1",
        role: "assistant",
        text: "done",
        turnId: "turn-1",
      },
    ];

    const blocks = buildAgentTranscriptBlocks(messages);

    expect(blocks.map((block) => block.kind)).toEqual([
      "message",
      "changeGroup",
      "message",
      "tool",
    ]);
    expect(blocks[1]).toMatchObject({
      kind: "changeGroup",
      turnId: "turn-1",
      status: "complete",
      tools: [
        {
          itemId: "patch-1",
          kind: "fileChange",
        },
      ],
    });
    expect(blocks[3]).toMatchObject({
      kind: "tool",
      status: "complete",
      tool: {
        itemId: "merged-diff:turn-1",
        kind: "diff",
        title: "Edited 1 file",
        subtitle: "+1 -1",
      },
    });
  });

  it("keeps multiple file change items separate while merging them in the final diff", () => {
    const messages: AgentTranscriptBlockMessage[] = [
      fileChangeMessage("patch-1", "turn-1", "src/a.ts"),
      fileChangeMessage("patch-2", "turn-1", "src/b.ts"),
      {
        messageId: "agent-1",
        role: "assistant",
        text: "done",
        turnId: "turn-1",
      },
    ];

    const blocks = buildAgentTranscriptBlocks(messages);

    expect(blocks.map((block) => block.kind)).toEqual([
      "changeGroup",
      "changeGroup",
      "message",
      "tool",
    ]);
    expect(blocks[0]).toMatchObject({
      kind: "changeGroup",
      tools: [{ itemId: "patch-1" }],
    });
    expect(blocks[1]).toMatchObject({
      kind: "changeGroup",
      tools: [{ itemId: "patch-2" }],
    });
    expect(blocks[3]).toMatchObject({
      kind: "tool",
      tool: {
        itemId: "merged-diff:turn-1",
        kind: "diff",
        title: "Edited 2 files",
        subtitle: "+2 -2",
        changes: [
          { path: "src/a.ts" },
          { path: "src/b.ts" },
        ],
      },
    });
  });

  it("keeps a real turn diff as the merged diff and avoids a synthetic duplicate", () => {
    const messages: AgentTranscriptBlockMessage[] = [
      diffMessage("diff-1", "turn-1"),
      fileChangeMessage("patch-1", "turn-1", "src/app.ts"),
    ];

    const blocks = buildAgentTranscriptBlocks(messages);

    expect(blocks.map((block) => block.kind)).toEqual([
      "changeGroup",
      "tool",
    ]);
    expect(blocks[1]).toMatchObject({
      kind: "tool",
      tool: {
        itemId: "turn-diff:turn-1",
        kind: "diff",
      },
    });
  });

  it("does not synthesize a merged diff while file changes are still streaming", () => {
    const messages = [
      fileChangeMessage("patch-1", "turn-1", "src/app.ts", "streaming"),
    ];

    const blocks = buildAgentTranscriptBlocks(messages);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: "changeGroup",
      status: "streaming",
      tools: [
        {
          itemId: "patch-1",
          kind: "fileChange",
        },
      ],
    });
  });

  it("separates turn activities from the final merged diff summary", () => {
    const messages: AgentTranscriptBlockMessage[] = [
      {
        messageId: "user-1",
        role: "user",
        text: "run it",
        turnId: "turn-1",
      },
      {
        messageId: "command-1",
        role: "tool",
        text: "Run command",
        status: "complete",
        turnId: "turn-1",
        tool: {
          itemId: "command-1",
          turnId: "turn-1",
          kind: "command",
          title: "Run command",
          subtitle: "echo ok",
          status: "complete",
          body: "ok",
          language: "text",
          mode: "replace",
          changes: [],
        },
      },
      fileChangeMessage("patch-1", "turn-1", "src/app.ts"),
      {
        messageId: "agent-1",
        role: "assistant",
        text: "done",
        turnId: "turn-1",
      },
    ];

    const blocks = buildAgentTranscriptBlocks(messages);
    const activities = agentTranscriptActivitiesByTurn(blocks);
    const conversation = agentTranscriptConversationBlocks(blocks);

    expect(activities["turn-1"].map((block) => block.kind)).toEqual([
      "tool",
      "changeGroup",
    ]);
    expect(conversation.map((block) => block.kind)).toEqual(["message", "message", "tool"]);
    expect(conversation.at(-1)).toMatchObject({
      kind: "tool",
      tool: { kind: "diff", itemId: "merged-diff:turn-1" },
    });
  });

  it("keeps turn activities visible when a paginated history page has no user anchor", () => {
    const blocks = buildAgentTranscriptBlocks([
      {
        messageId: "command-1",
        role: "tool",
        text: "Run command",
        status: "complete",
        turnId: "turn-1",
        tool: {
          itemId: "command-1",
          turnId: "turn-1",
          kind: "command",
          title: "Run command",
          subtitle: "pwd",
          status: "complete",
          body: "/work",
          language: "text",
          mode: "replace",
          changes: [],
        },
      },
    ] satisfies AgentTranscriptBlockMessage[]);

    expect(agentTranscriptActivitiesByTurn(blocks)).toEqual({});
    expect(agentTranscriptConversationBlocks(blocks)).toHaveLength(1);
    expect(agentTranscriptConversationBlocks(blocks)[0]).toMatchObject({ kind: "tool" });
  });
});
