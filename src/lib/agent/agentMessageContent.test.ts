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

  it("parses bold, emphasis, and safe links", () => {
    expect(parseAgentInlineSegments(
      "Use **bold** and *emphasis* with [docs](https://example.com).",
    )).toEqual([
      { kind: "text", text: "Use " },
      { kind: "strong", text: "bold" },
      { kind: "text", text: " and " },
      { kind: "emphasis", text: "emphasis" },
      { kind: "text", text: " with " },
      { kind: "link", text: "docs", href: "https://example.com" },
      { kind: "text", text: "." },
    ]);
  });

  it("parses absolute remote file links separately from web links", () => {
    expect(parseAgentInlineSegments(
      "Open [gansu_peak_benefit_calculator.py](/ssd/shuhe_product/main/load_avoid/gansu_peak_benefit_calculator.py).",
    )).toEqual([
      { kind: "text", text: "Open " },
      {
        kind: "fileLink",
        text: "gansu_peak_benefit_calculator.py",
        path: "/ssd/shuhe_product/main/load_avoid/gansu_peak_benefit_calculator.py",
      },
      { kind: "text", text: "." },
    ]);
  });

  it("leaves unsafe links as text", () => {
    expect(parseAgentInlineSegments("[bad](javascript:alert(1))")).toEqual([
      { kind: "text", text: "[bad](javascript:alert(1))" },
    ]);
  });

  it("parses headings, quotes, and tables", () => {
    expect(parseAgentMessageContent([
      "## Result",
      "",
      "> **Note** this is quoted",
      "> with [link](mailto:test@example.com)",
      "",
      "| File | Status | Lines |",
      "| :--- | :----: | ---: |",
      "| `a.ts` | **ok** | 12 |",
      "| b.ts | pending | 3 |",
    ].join("\n"))).toEqual([
      {
        blockId: "heading-1",
        kind: "heading",
        level: 2,
        segments: [
          { kind: "text", text: "Result" },
        ],
      },
      {
        blockId: "quote-2",
        kind: "quote",
        lines: [
          [
            { kind: "strong", text: "Note" },
            { kind: "text", text: " this is quoted" },
          ],
          [
            { kind: "text", text: "with " },
            { kind: "link", text: "link", href: "mailto:test@example.com" },
          ],
        ],
      },
      {
        blockId: "table-3",
        kind: "table",
        headers: [
          [{ kind: "text", text: "File" }],
          [{ kind: "text", text: "Status" }],
          [{ kind: "text", text: "Lines" }],
        ],
        rows: [
          [
            [{ kind: "code", text: "a.ts" }],
            [{ kind: "strong", text: "ok" }],
            [{ kind: "text", text: "12" }],
          ],
          [
            [{ kind: "text", text: "b.ts" }],
            [{ kind: "text", text: "pending" }],
            [{ kind: "text", text: "3" }],
          ],
        ],
        alignments: ["left", "center", "right"],
      },
    ]);
  });
});
