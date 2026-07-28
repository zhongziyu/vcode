export type AgentInlineSegment =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "emphasis"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "fileLink"; text: string; path: string };

export type AgentTableAlignment = "left" | "center" | "right" | null;

export type AgentMessageBlock =
  | {
    blockId: string;
    kind: "paragraph";
    segments: AgentInlineSegment[];
  }
  | {
    blockId: string;
    kind: "heading";
    level: number;
    segments: AgentInlineSegment[];
  }
  | {
    blockId: string;
    kind: "quote";
    lines: AgentInlineSegment[][];
  }
  | {
    blockId: string;
    kind: "list";
    ordered: boolean;
    items: AgentInlineSegment[][];
  }
  | {
    blockId: string;
    kind: "table";
    headers: AgentInlineSegment[][];
    rows: AgentInlineSegment[][][];
    alignments: AgentTableAlignment[];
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
  let quoteLines: AgentInlineSegment[][] = [];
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

  function flushQuote() {
    if (quoteLines.length === 0) {
      return;
    }

    blocks.push({
      blockId: nextBlockId("quote"),
      kind: "quote",
      lines: quoteLines,
    });
    quoteLines = [];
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

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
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
      flushQuote();
      codeLanguage = codeFenceLanguage(line);
      codeLines = [];
      inCodeFence = true;
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      flushQuote();
      continue;
    }

    const table = tableFromLines(lines, index, () => nextBlockId("table"));
    if (table) {
      flushParagraph();
      flushList();
      flushQuote();
      blocks.push(table.block);
      index = table.nextIndex - 1;
      continue;
    }

    const quoteLine = quoteLineFromLine(line);
    if (quoteLine !== null) {
      flushParagraph();
      flushList();
      quoteLines.push(parseAgentInlineSegments(quoteLine));
      continue;
    }

    const listItem = listItemFromLine(line);
    if (listItem) {
      flushParagraph();
      flushQuote();
      if (listItems.length > 0 && listOrdered !== listItem.ordered) {
        flushList();
      }
      listOrdered = listItem.ordered;
      listItems.push(parseAgentInlineSegments(listItem.text));
      continue;
    }

    flushList();
    flushQuote();

    const heading = headingFromLine(line);
    if (heading) {
      flushParagraph();
      blocks.push({
        blockId: nextBlockId("heading"),
        kind: "heading",
        level: heading.level,
        segments: parseAgentInlineSegments(heading.text),
      });
      continue;
    }

    paragraphLines.push(line);
  }

  if (inCodeFence) {
    flushCode();
  }
  flushParagraph();
  flushList();
  flushQuote();

  return blocks;
}

export function parseAgentInlineSegments(text: string): AgentInlineSegment[] {
  const segments: AgentInlineSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const token = inlineTokenAt(text, cursor);
    if (!token) {
      appendInlineSegment(segments, "text", text[cursor]);
      cursor += 1;
      continue;
    }

    appendInlineToken(segments, token.segment);
    cursor = token.end;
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

function appendInlineToken(
  segments: AgentInlineSegment[],
  segment: AgentInlineSegment,
) {
  if (!segment.text) {
    return;
  }

  if (segment.kind === "text" || segment.kind === "code") {
    appendInlineSegment(segments, segment.kind, segment.text);
    return;
  }

  segments.push(segment);
}

function inlineTokenAt(
  text: string,
  cursor: number,
): { segment: AgentInlineSegment; end: number } | null {
  const char = text[cursor];

  if (char === "`") {
    const end = text.indexOf("`", cursor + 1);
    if (end > cursor + 1) {
      return {
        segment: { kind: "code", text: text.slice(cursor + 1, end) },
        end: end + 1,
      };
    }
    return null;
  }

  if (char === "[") {
    const link = linkTokenAt(text, cursor);
    if (link) {
      return link;
    }
  }

  if (text.startsWith("**", cursor) || text.startsWith("__", cursor)) {
    const marker = text.slice(cursor, cursor + 2);
    const end = text.indexOf(marker, cursor + 2);
    if (end > cursor + 2) {
      return {
        segment: { kind: "strong", text: text.slice(cursor + 2, end) },
        end: end + 2,
      };
    }
  }

  if ((char === "*" || char === "_") && canStartEmphasis(text, cursor, char)) {
    const end = text.indexOf(char, cursor + 1);
    if (end > cursor + 1) {
      return {
        segment: { kind: "emphasis", text: text.slice(cursor + 1, end) },
        end: end + 1,
      };
    }
  }

  return null;
}

function linkTokenAt(
  text: string,
  cursor: number,
): { segment: AgentInlineSegment; end: number } | null {
  const labelEnd = text.indexOf("]", cursor + 1);
  if (labelEnd <= cursor + 1 || text[labelEnd + 1] !== "(") {
    return null;
  }

  const hrefEnd = text.indexOf(")", labelEnd + 2);
  if (hrefEnd <= labelEnd + 2) {
    return null;
  }

  const label = text.slice(cursor + 1, labelEnd).trim();
  const href = text.slice(labelEnd + 2, hrefEnd).trim();
  if (!label) {
    return null;
  }

  const filePath = remoteFilePathFromHref(href);
  if (filePath) {
    return {
      segment: {
        kind: "fileLink",
        text: label,
        path: filePath,
      },
      end: hrefEnd + 1,
    };
  }

  const safeHref = safeLinkHref(href);
  if (!safeHref) {
    return null;
  }

  return {
    segment: {
      kind: "link",
      text: label,
      href: safeHref,
    },
    end: hrefEnd + 1,
  };
}

function safeLinkHref(href: string) {
  if (/^(https?:\/\/|mailto:)/i.test(href)) {
    return href;
  }

  return "";
}

function remoteFilePathFromHref(href: string) {
  if (!href.startsWith("/") || href.startsWith("//")) {
    return "";
  }

  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

function canStartEmphasis(text: string, cursor: number, marker: string) {
  if (marker !== "_") {
    return true;
  }

  const previous = text[cursor - 1] ?? "";
  const next = text[cursor + 1] ?? "";
  return !(isWordCharacter(previous) && isWordCharacter(next));
}

function isWordCharacter(value: string) {
  return /^[A-Za-z0-9]$/.test(value);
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

function headingFromLine(line: string): { level: number; text: string } | null {
  const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
  if (!heading) {
    return null;
  }

  return {
    level: heading[1].length,
    text: heading[2].replace(/\s+#+\s*$/, ""),
  };
}

function quoteLineFromLine(line: string) {
  const quote = line.match(/^\s*>\s?(.*)$/);
  return quote ? quote[1] : null;
}

function tableFromLines(
  lines: string[],
  index: number,
  nextBlockId: () => string,
): { block: Extract<AgentMessageBlock, { kind: "table" }>; nextIndex: number } | null {
  const headerCells = splitTableCells(lines[index]);
  const separatorCells = splitTableCells(lines[index + 1] ?? "");
  if (
    headerCells.length < 2
    || separatorCells.length !== headerCells.length
    || !separatorCells.every(isTableSeparatorCell)
  ) {
    return null;
  }

  const rows: AgentInlineSegment[][][] = [];
  let nextIndex = index + 2;
  while (nextIndex < lines.length) {
    const rowCells = splitTableCells(lines[nextIndex]);
    if (rowCells.length < 2) {
      break;
    }

    rows.push(normalizeTableCells(rowCells, headerCells.length).map(parseAgentInlineSegments));
    nextIndex += 1;
  }

  return {
    block: {
      blockId: nextBlockId(),
      kind: "table",
      headers: headerCells.map(parseAgentInlineSegments),
      rows,
      alignments: separatorCells.map(tableAlignmentFromSeparator),
    },
    nextIndex,
  };
}

function splitTableCells(line: string) {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) {
    return [];
  }

  const withoutOuterPipes = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "");
  return withoutOuterPipes.split("|").map((cell) => cell.trim());
}

function normalizeTableCells(cells: string[], count: number) {
  return Array.from({ length: count }, (_, index) => cells[index] ?? "");
}

function isTableSeparatorCell(cell: string) {
  return /^:?-{3,}:?$/.test(cell.trim());
}

function tableAlignmentFromSeparator(cell: string): AgentTableAlignment {
  const trimmed = cell.trim();
  const left = trimmed.startsWith(":");
  const right = trimmed.endsWith(":");
  if (left && right) {
    return "center";
  }
  if (right) {
    return "right";
  }
  if (left) {
    return "left";
  }

  return null;
}
