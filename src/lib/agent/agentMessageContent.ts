export type AgentInlineSegment =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string };

export type AgentMessageBlock =
  | {
    blockId: string;
    kind: "paragraph";
    segments: AgentInlineSegment[];
  }
  | {
    blockId: string;
    kind: "list";
    ordered: boolean;
    items: AgentInlineSegment[][];
  }
  | {
    blockId: string;
    kind: "code";
    language: string;
    code: string;
  };

export function parseAgentMessageContent(text: string): AgentMessageBlock[] {
  const normalizedText = text.replace(/\r\n?/g, "\n");
  const lines = normalizedText.split("\n");
  const blocks: AgentMessageBlock[] = [];
  let nextBlockSerial = 1;
  let paragraphLines: string[] = [];
  let listItems: AgentInlineSegment[][] = [];
  let listOrdered = false;
  let codeLanguage = "";
  let codeLines: string[] = [];
  let inCodeFence = false;

  function nextBlockId(kind: AgentMessageBlock["kind"]) {
    return `${kind}-${nextBlockSerial++}`;
  }

  function flushParagraph() {
    const text = paragraphLines.join("\n").trimEnd();
    paragraphLines = [];
    if (!text.trim()) {
      return;
    }

    blocks.push({
      blockId: nextBlockId("paragraph"),
      kind: "paragraph",
      segments: parseAgentInlineSegments(text),
    });
  }

  function flushList() {
    if (listItems.length === 0) {
      return;
    }

    blocks.push({
      blockId: nextBlockId("list"),
      kind: "list",
      ordered: listOrdered,
      items: listItems,
    });
    listItems = [];
  }

  function flushCode() {
    blocks.push({
      blockId: nextBlockId("code"),
      kind: "code",
      language: codeLanguage,
      code: codeLines.join("\n"),
    });
    codeLanguage = "";
    codeLines = [];
    inCodeFence = false;
  }

  for (const line of lines) {
    if (inCodeFence) {
      if (isCodeFence(line)) {
        flushCode();
      } else {
        codeLines.push(line);
      }
      continue;
    }

    if (isCodeFence(line)) {
      flushParagraph();
      flushList();
      codeLanguage = codeFenceLanguage(line);
      codeLines = [];
      inCodeFence = true;
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    const listItem = listItemFromLine(line);
    if (listItem) {
      flushParagraph();
      if (listItems.length > 0 && listOrdered !== listItem.ordered) {
        flushList();
      }
      listOrdered = listItem.ordered;
      listItems.push(parseAgentInlineSegments(listItem.text));
      continue;
    }

    flushList();
    paragraphLines.push(line);
  }

  if (inCodeFence) {
    flushCode();
  }
  flushParagraph();
  flushList();

  return blocks;
}

export function parseAgentInlineSegments(text: string): AgentInlineSegment[] {
  const segments: AgentInlineSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const start = text.indexOf("`", cursor);
    if (start < 0) {
      appendInlineSegment(segments, "text", text.slice(cursor));
      break;
    }

    const end = text.indexOf("`", start + 1);
    if (end < 0) {
      appendInlineSegment(segments, "text", text.slice(cursor));
      break;
    }

    appendInlineSegment(segments, "text", text.slice(cursor, start));
    const codeText = text.slice(start + 1, end);
    if (codeText) {
      appendInlineSegment(segments, "code", codeText);
    } else {
      appendInlineSegment(segments, "text", "``");
    }
    cursor = end + 1;
  }

  return segments.length > 0 ? segments : [{ kind: "text", text: "" }];
}

function appendInlineSegment(
  segments: AgentInlineSegment[],
  kind: AgentInlineSegment["kind"],
  text: string,
) {
  if (!text) {
    return;
  }

  const previous = segments[segments.length - 1];
  if (previous?.kind === kind) {
    previous.text = `${previous.text}${text}`;
    return;
  }

  segments.push({ kind, text });
}

function isCodeFence(line: string) {
  const trimmed = line.trim();
  return trimmed.startsWith("```");
}

function codeFenceLanguage(line: string) {
  const info = line.trim().slice(3).trim();
  const language = info.split(/\s+/)[0] ?? "";
  return language.replace(/[^\w.+#-]/g, "").toLowerCase();
}

function listItemFromLine(line: string): { ordered: boolean; text: string } | null {
  const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
  if (unordered) {
    return {
      ordered: false,
      text: unordered[1],
    };
  }

  const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
  if (ordered) {
    return {
      ordered: true,
      text: ordered[1],
    };
  }

  return null;
}
