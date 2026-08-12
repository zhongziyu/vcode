import type {
  AgentChatMessageStatus,
  AgentChatTool,
} from "./agentWorkspaceModel";
import type {
  CodexToolEvent,
  CodexToolFileChange,
} from "./codexAppServerProtocol";

export type AgentTranscriptTool = AgentChatTool | CodexToolEvent;

export type AgentTranscriptBlockMessage = {
  messageId: string;
  role: "user" | "assistant" | "system" | "tool";
  text: string;
  status?: AgentChatMessageStatus;
  turnId?: string;
  tool?: AgentTranscriptTool;
};

export type AgentTranscriptBlock<TMessage extends AgentTranscriptBlockMessage> =
  | {
    kind: "message";
    blockId: string;
    message: TMessage;
  }
  | {
    kind: "tool";
    blockId: string;
    message: TMessage;
    tool: AgentTranscriptTool;
    status: AgentChatMessageStatus;
  }
  | {
    kind: "changeGroup";
    blockId: string;
    turnId: string;
    tools: AgentTranscriptTool[];
    status: AgentChatMessageStatus;
  };

export type AgentTranscriptActivityBlock = Exclude<
  AgentTranscriptBlock<AgentTranscriptBlockMessage>,
  { kind: "message" }
>;

export function agentTranscriptActivitiesByTurn<TMessage extends AgentTranscriptBlockMessage>(
  blocks: AgentTranscriptBlock<TMessage>[],
): Record<string, AgentTranscriptActivityBlock[]> {
  const activitiesByTurn: Record<string, AgentTranscriptActivityBlock[]> = {};
  const anchoredTurnIds = transcriptUserTurnIds(blocks);
  for (const block of blocks) {
    if (block.kind === "message") {
      continue;
    }

    const turnId = transcriptActivityTurnId(block);
    if (!turnId || !anchoredTurnIds.has(turnId) || isTurnResultSummary(block)) {
      continue;
    }

    const activities = activitiesByTurn[turnId] ?? [];
    activities.push(block as AgentTranscriptActivityBlock);
    activitiesByTurn[turnId] = activities;
  }

  return activitiesByTurn;
}

export function agentTranscriptConversationBlocks<TMessage extends AgentTranscriptBlockMessage>(
  blocks: AgentTranscriptBlock<TMessage>[],
): AgentTranscriptBlock<TMessage>[] {
  const anchoredTurnIds = transcriptUserTurnIds(blocks);
  return blocks.filter((block) => (
    block.kind === "message"
    || !anchoredTurnIds.has(transcriptActivityTurnId(block))
    || isTurnResultSummary(block)
  ));
}

function transcriptUserTurnIds<TMessage extends AgentTranscriptBlockMessage>(
  blocks: AgentTranscriptBlock<TMessage>[],
) {
  return new Set(blocks.flatMap((block) => (
    block.kind === "message" && block.message.role === "user" && block.message.turnId
      ? [block.message.turnId]
      : []
  )));
}

function transcriptActivityTurnId<TMessage extends AgentTranscriptBlockMessage>(
  block: Exclude<AgentTranscriptBlock<TMessage>, { kind: "message" }>,
) {
  return block.kind === "changeGroup"
    ? block.turnId
    : block.message.turnId ?? block.tool.turnId;
}

function isTurnResultSummary<TMessage extends AgentTranscriptBlockMessage>(
  block: Exclude<AgentTranscriptBlock<TMessage>, { kind: "message" }>,
) {
  return block.kind === "tool" && block.tool.kind === "diff";
}

export type AgentTranscriptBlockOptions<TMessage extends AgentTranscriptBlockMessage> = {
  getToolStatus?: (message: TMessage) => AgentChatMessageStatus;
  getTurnId?: (message: TMessage) => string;
  includeSyntheticMergedDiff?: boolean;
};

type ChangeGroup = {
  key: string;
  turnId: string;
  renderAfterMessageId: string;
  tools: AgentTranscriptTool[];
  status: AgentChatMessageStatus;
};

type TurnSummary = {
  turnId: string;
  lastMessageId: string;
  hasRealDiff: boolean;
  realDiffs: DeferredTool[];
  fileChangeTools: AgentTranscriptTool[];
  status: AgentChatMessageStatus;
};

type DeferredTool = {
  blockId: string;
  tool: AgentTranscriptTool;
  status: AgentChatMessageStatus;
};

export function buildAgentTranscriptBlocks<TMessage extends AgentTranscriptBlockMessage>(
  messages: TMessage[],
  options: AgentTranscriptBlockOptions<TMessage> = {},
): AgentTranscriptBlock<TMessage>[] {
  const getToolStatus = options.getToolStatus ?? defaultMessageStatus;
  const getTurnId = options.getTurnId ?? defaultTurnId;
  const includeSyntheticMergedDiff = options.includeSyntheticMergedDiff ?? true;
  const changeGroupsByMessageId = new Map<string, ChangeGroup>();
  const turnSummariesById = new Map<string, TurnSummary>();

  for (const message of messages) {
    const turnId = getTurnId(message);
    if (turnId) {
      const summary = turnSummariesById.get(turnId) ?? {
        turnId,
        lastMessageId: message.messageId,
        hasRealDiff: false,
        realDiffs: [],
        fileChangeTools: [],
        status: "complete" as AgentChatMessageStatus,
      };
      summary.lastMessageId = message.messageId;
      if (isMergedDiffTool(message.tool)) {
        summary.hasRealDiff = true;
        summary.realDiffs = [
          {
            blockId: `tool:${message.messageId}`,
            tool: message.tool,
            status: getToolStatus(message),
          },
        ];
      }
      if (isCompactChangeTool(message.tool)) {
        summary.fileChangeTools.push(message.tool);
        summary.status = mergeStatus(summary.status, getToolStatus(message));
      }
      turnSummariesById.set(turnId, summary);
    }

    if (isCompactChangeTool(message.tool)) {
      changeGroupsByMessageId.set(message.messageId, {
        key: `message:${message.messageId}`,
        turnId,
        renderAfterMessageId: message.messageId,
        tools: [message.tool],
        status: getToolStatus(message),
      });
    }
  }

  const groupsByRenderMessageId = new Map<string, ChangeGroup[]>();
  for (const group of changeGroupsByMessageId.values()) {
    const groups = groupsByRenderMessageId.get(group.renderAfterMessageId) ?? [];
    groups.push(group);
    groupsByRenderMessageId.set(group.renderAfterMessageId, groups);
  }

  const mergedDiffsByRenderMessageId = new Map<string, DeferredTool[]>();
  for (const summary of turnSummariesById.values()) {
    if (summary.hasRealDiff) {
      mergedDiffsByRenderMessageId.set(summary.lastMessageId, summary.realDiffs);
      continue;
    }
    if (
      !includeSyntheticMergedDiff
      || summary.fileChangeTools.length === 0
      || summary.status !== "complete"
    ) {
      continue;
    }

    const tool = createMergedDiffTool(summary);
    const tools = mergedDiffsByRenderMessageId.get(summary.lastMessageId) ?? [];
    tools.push({
      blockId: `tool:${tool.itemId}`,
      tool,
      status: "complete",
    });
    mergedDiffsByRenderMessageId.set(summary.lastMessageId, tools);
  }

  const blocks: AgentTranscriptBlock<TMessage>[] = [];
  for (const message of messages) {
    if (
      message.tool
      && !isCompactChangeTool(message.tool)
      && !isDeferredMergedDiff(message, getTurnId)
    ) {
      blocks.push({
        kind: "tool",
        blockId: `tool:${message.messageId}`,
        message,
        tool: message.tool,
        status: getToolStatus(message),
      });
    } else if (!message.tool) {
      blocks.push({
        kind: "message",
        blockId: `message:${message.messageId}`,
        message,
      });
    }

    for (const group of groupsByRenderMessageId.get(message.messageId) ?? []) {
      blocks.push({
        kind: "changeGroup",
        blockId: `change:${group.key}`,
        turnId: group.turnId,
        tools: group.tools,
        status: group.status,
      });
    }

    for (const deferred of mergedDiffsByRenderMessageId.get(message.messageId) ?? []) {
      blocks.push({
        kind: "tool",
        blockId: deferred.blockId,
        message,
        tool: deferred.tool,
        status: deferred.status,
      });
    }
  }

  return blocks;
}

export function isCompactChangeTool(tool: AgentTranscriptTool | undefined): tool is AgentTranscriptTool {
  return Boolean(
    tool
      && tool.kind === "fileChange"
      && tool.changes.length > 0,
  );
}

function isMergedDiffTool(tool: AgentTranscriptTool | undefined): tool is AgentTranscriptTool {
  return Boolean(tool && tool.kind === "diff" && tool.changes.length > 0);
}

function isDeferredMergedDiff<TMessage extends AgentTranscriptBlockMessage>(
  message: TMessage,
  getTurnId: (message: TMessage) => string,
) {
  return Boolean(getTurnId(message) && isMergedDiffTool(message.tool));
}

function createMergedDiffTool(summary: TurnSummary): CodexToolEvent {
  const changes = mergeFileChanges(summary.fileChangeTools);
  const additions = changes.reduce((total, change) => total + change.additions, 0);
  const deletions = changes.reduce((total, change) => total + change.deletions, 0);
  const fileLabel = changes.length === 1 ? "file" : "files";

  return {
    itemId: `merged-diff:${summary.turnId}`,
    turnId: summary.turnId,
    kind: "diff",
    title: `Edited ${changes.length} ${fileLabel}`,
    subtitle: `+${additions} -${deletions}`,
    status: "complete",
    body: changes.map((change) => change.diff.trimEnd()).filter(Boolean).join("\n"),
    language: "diff",
    mode: "replace",
    changes,
  };
}

function mergeFileChanges(tools: AgentTranscriptTool[]): CodexToolFileChange[] {
  const changesByPath = new Map<string, CodexToolFileChange>();
  for (const tool of tools) {
    for (const change of tool.changes) {
      const path = change.path || "Unknown file";
      const previous = changesByPath.get(path);
      if (previous) {
        changesByPath.set(path, {
          ...previous,
          additions: previous.additions + change.additions,
          deletions: previous.deletions + change.deletions,
          diff: [previous.diff.trimEnd(), change.diff.trimEnd()].filter(Boolean).join("\n"),
        });
        continue;
      }

      changesByPath.set(path, {
        ...change,
        path,
      });
    }
  }

  return Array.from(changesByPath.values());
}

function defaultMessageStatus(message: AgentTranscriptBlockMessage): AgentChatMessageStatus {
  const rawToolStatus = message.tool && "status" in message.tool
    ? message.tool.status
    : undefined;
  return message.status ?? toolStatus(rawToolStatus);
}

function defaultTurnId(message: AgentTranscriptBlockMessage) {
  return message.turnId ?? message.tool?.turnId ?? "";
}

function toolStatus(value: unknown): AgentChatMessageStatus {
  if (value === "running") {
    return "streaming";
  }
  if (value === "failed") {
    return "failed";
  }

  return "complete";
}

function mergeStatus(
  current: AgentChatMessageStatus,
  next: AgentChatMessageStatus,
): AgentChatMessageStatus {
  if (current === "failed" || next === "failed") {
    return "failed";
  }
  if (current === "streaming" || next === "streaming") {
    return "streaming";
  }

  return "complete";
}
