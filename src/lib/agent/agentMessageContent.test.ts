import { describe, expect, it } from "vitest";
import {
  parseAgentInlineSegments,
  parseAgentMessageContent,
} from "./agentMessageContent";

describe("agentMessageContent", () => {
  it("parses fenced code blocks without treating code as markdown", () => {
    expect(parseAgentMessageContent([
      "Here is the patch:",
      "",
      "```ts",
      "const value = `literal`;",
      "console.log(value);",
      "```",
      "",
      "Looks good.",
    ].join("\n"))).toEqual([
      {
        blockId: "paragraph-1",
        kind: "paragraph",
        segments: [
          { kind: "text", text: "Here is the patch:" },
        ],
      },
      {
        blockId: "code-2",
        kind: "code",
        language: "ts",
        code: "const value = `literal`;\nconsole.log(value);",
      },
      {
        blockId: "paragraph-3",
        kind: "paragraph",
        segments: [
          { kind: "text", text: "Looks good." },
        ],
      },
    ]);
  });

  it("renders unclosed streaming fences as code blocks", () => {
    expect(parseAgentMessageContent([
      "```python",
      "print('still streaming')",
    ].join("\n"))).toEqual([
      {
        blockId: "code-1",
        kind: "code",
        language: "python",
        code: "print('still streaming')",
      },
    ]);
  });

  it("parses ordered and unordered lists with inline code", () => {
    expect(parseAgentMessageContent([
      "- Run `npm test`",
      "- Check output",
      "",
      "1. Build",
      "2. Ship",
    ].join("\n"))).toEqual([
      {
        blockId: "list-1",
        kind: "list",
        ordered: false,
        items: [
          [
            { kind: "text", text: "Run " },
            { kind: "code", text: "npm test" },
          ],
          [
            { kind: "text", text: "Check output" },
          ],
        ],
      },
      {
        blockId: "list-2",
        kind: "list",
        ordered: true,
        items: [
          [
            { kind: "text", text: "Build" },
          ],
          [
            { kind: "text", text: "Ship" },
          ],
        ],
      },
    ]);
  });

  it("leaves unmatched inline backticks as text", () => {
    expect(parseAgentInlineSegments("Use `unterminated")).toEqual([
      { kind: "text", text: "Use `unterminated" },
    ]);
  });
});
