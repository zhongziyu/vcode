import { describe, expect, it } from "vitest";
import {
  buildAgentTranscriptBlocks,
  type AgentTranscriptBlockMessage,
} from "./agentTranscriptBlocks";

describe("agentTranscriptBlocks", () => {
  it("groups file changes by turn and renders them after the turn text", () => {
    const messages: AgentTranscriptBlockMessage[] = [
      {
        messageId: "user-1",
        role: "user",
        text: "change it",
        turnId: "turn-1",
      },
      {
        messageId: "patch-1",
        role: "tool",
        text: "Edited 1 file",
        turnId: "turn-1",
        tool: {
          itemId: "patch-1",
          turnId: "turn-1",
          kind: "fileChange",
          title: "Edited 1 file",
          subtitle: "+1 -1",
          body: "@@\n-old\n+new\n",
          language: "diff",
          changes: [
            {
              path: "src/app.ts",
              kind: "update",
              additions: 1,
              deletions: 1,
              diff: "@@\n-old\n+new\n",
            },
          ],
        },
      },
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
      "message",
      "changeGroup",
    ]);
    expect(blocks[2]).toMatchObject({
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
  });

  it("combines multiple file change items in the same turn", () => {
    const messages: AgentTranscriptBlockMessage[] = [
      {
        messageId: "patch-1",
        role: "tool",
        text: "Edited 1 file",
        status: "streaming",
        turnId: "turn-1",
        tool: {
          itemId: "patch-1",
          turnId: "turn-1",
          kind: "fileChange",
          title: "Edited 1 file",
          subtitle: "+1 -0",
          body: "+one\n",
          language: "diff",
          changes: [
            {
              path: "src/a.ts",
              kind: "update",
              additions: 1,
              deletions: 0,
              diff: "+one\n",
            },
          ],
        },
      },
      {
        messageId: "patch-2",
        role: "tool",
        text: "Edited 1 file",
        status: "complete",
        turnId: "turn-1",
        tool: {
          itemId: "patch-2",
          turnId: "turn-1",
          kind: "fileChange",
          title: "Edited 1 file",
          subtitle: "+0 -1",
          body: "-two\n",
          language: "diff",
          changes: [
            {
              path: "src/b.ts",
              kind: "update",
              additions: 0,
              deletions: 1,
              diff: "-two\n",
            },
          ],
        },
      },
    ];

    const blocks = buildAgentTranscriptBlocks(messages);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: "changeGroup",
      status: "streaming",
      tools: [
        { itemId: "patch-1" },
        { itemId: "patch-2" },
      ],
    });
  });

  it("drops working diff tools when final fileChange data arrives", () => {
    const messages: AgentTranscriptBlockMessage[] = [
      {
        messageId: "diff-1",
        role: "tool",
        text: "Working diff",
        status: "streaming",
        turnId: "turn-1",
        tool: {
          itemId: "turn-diff:turn-1",
          turnId: "turn-1",
          kind: "diff",
          title: "Working diff",
          subtitle: "+1 -0",
          body: "+draft\n",
          language: "diff",
          changes: [
            {
              path: "src/app.ts",
              kind: "update",
              additions: 1,
              deletions: 0,
              diff: "+draft\n",
            },
          ],
        },
      },
      {
        messageId: "patch-1",
        role: "tool",
        text: "Edited 1 file",
        status: "complete",
        turnId: "turn-1",
        tool: {
          itemId: "patch-1",
          turnId: "turn-1",
          kind: "fileChange",
          title: "Edited 1 file",
          subtitle: "+1 -1",
          body: "@@\n-old\n+new\n",
          language: "diff",
          changes: [
            {
              path: "src/app.ts",
              kind: "update",
              additions: 1,
              deletions: 1,
              diff: "@@\n-old\n+new\n",
            },
          ],
        },
      },
    ];

    const blocks = buildAgentTranscriptBlocks(messages);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: "changeGroup",
      status: "complete",
      tools: [
        {
          itemId: "patch-1",
          kind: "fileChange",
        },
      ],
    });
  });
});
