import type {
  AgentChatMessageStatus,
  AgentChatTool,
} from "./agentWorkspaceModel";
import type { CodexToolEvent } from "./codexAppServerProtocol";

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

export type AgentTranscriptBlockOptions<TMessage extends AgentTranscriptBlockMessage> = {
  getToolStatus?: (message: TMessage) => AgentChatMessageStatus;
  getTurnId?: (message: TMessage) => string;
};

type ChangeGroup = {
  key: string;
  turnId: string;
  firstIndex: number;
  renderAfterMessageId: string;
  tools: AgentTranscriptTool[];
  status: AgentChatMessageStatus;
};

export function buildAgentTranscriptBlocks<TMessage extends AgentTranscriptBlockMessage>(
  messages: TMessage[],
  options: AgentTranscriptBlockOptions<TMessage> = {},
): AgentTranscriptBlock<TMessage>[] {
  const getToolStatus = options.getToolStatus ?? defaultMessageStatus;
  const getTurnId = options.getTurnId ?? defaultTurnId;
  const changeGroupsByKey = new Map<string, ChangeGroup>();
  const lastMessageIdByTurn = new Map<string, string>();

  messages.forEach((message, index) => {
    const turnId = getTurnId(message);
    if (turnId) {
      lastMessageIdByTurn.set(turnId, message.messageId);
    }

    if (!isChangeTool(message.tool)) {
      return;
    }

    const groupKey = turnId || `message:${message.messageId}`;
    const group = changeGroupsByKey.get(groupKey);
    if (group) {
      appendChangeTool(group, message.tool, getToolStatus(message));
      group.renderAfterMessageId = turnId
        ? lastMessageIdByTurn.get(turnId) ?? message.messageId
        : message.messageId;
      return;
    }

    changeGroupsByKey.set(groupKey, {
      key: groupKey,
      turnId,
      firstIndex: index,
      renderAfterMessageId: turnId
        ? lastMessageIdByTurn.get(turnId) ?? message.messageId
        : message.messageId,
      tools: [message.tool],
      status: getToolStatus(message),
    });
  });

  for (const group of changeGroupsByKey.values()) {
    if (group.turnId) {
      group.renderAfterMessageId = lastMessageIdByTurn.get(group.turnId) ?? group.renderAfterMessageId;
    }
  }

  const groupsByRenderMessageId = new Map<string, ChangeGroup[]>();
  for (const group of changeGroupsByKey.values()) {
    const groups = groupsByRenderMessageId.get(group.renderAfterMessageId) ?? [];
    groups.push(group);
    groupsByRenderMessageId.set(group.renderAfterMessageId, groups);
  }
  for (const groups of groupsByRenderMessageId.values()) {
    groups.sort((left, right) => left.firstIndex - right.firstIndex);
  }

  const blocks: AgentTranscriptBlock<TMessage>[] = [];
  for (const message of messages) {
    if (message.tool && !isChangeTool(message.tool)) {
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
  }

  return blocks;
}

export function isChangeTool(tool: AgentTranscriptTool | undefined): tool is AgentTranscriptTool {
  return Boolean(
    tool
      && (tool.kind === "fileChange" || tool.kind === "diff")
      && tool.changes.length > 0,
  );
}

function appendChangeTool(
  group: ChangeGroup,
  tool: AgentTranscriptTool,
  status: AgentChatMessageStatus,
) {
  const hasFileChange = group.tools.some((entry) => entry.kind === "fileChange");
  if (hasFileChange && tool.kind !== "fileChange") {
    return;
  }
  if (!hasFileChange && tool.kind === "fileChange") {
    group.tools = [tool];
    group.status = status;
    return;
  }

  group.tools = [...group.tools, tool];
  group.status = mergeStatus(group.status, status);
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
