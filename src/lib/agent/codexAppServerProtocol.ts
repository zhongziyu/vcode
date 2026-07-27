export type CodexRpcId = number | string;

export type CodexRpcRequest = {
  id: CodexRpcId;
  method: string;
  params?: unknown;
};

export type CodexRpcNotification = {
  method: string;
  params?: unknown;
};

export type CodexRpcOutboundMessage = CodexRpcRequest | CodexRpcNotification;

export type CodexRpcParsedMessage = {
  kind: "request" | "response" | "notification" | "invalid";
  id: CodexRpcId | null;
  method: string;
  summary: string;
  raw: string;
  value: unknown;
};

export type CodexRpcParseResult = {
  messages: CodexRpcParsedMessage[];
  pending: string;
};

export type CodexApprovalProfile = "ask" | "approve" | "full";
export type CodexApprovalPolicy = "untrusted" | "on-request" | "never";
export type CodexApprovalsReviewer = "user" | "auto_review";
export type CodexSandboxMode = "read-only" | "workspace-write" | "danger-full-access";
export type CodexReasoningEffort = "low" | "medium" | "high" | "ultra";

export type CodexThreadStartSettings = {
  approvalProfile: CodexApprovalProfile;
  approvalPolicy: CodexApprovalPolicy;
  approvalsReviewer: CodexApprovalsReviewer;
  sandbox: CodexSandboxMode;
  networkAccess: boolean;
  model: string;
  reasoningEffort: CodexReasoningEffort;
  ephemeral: boolean;
};

export type CodexThreadRuntimeSettings = {
  model: string;
  modelProvider: string;
  serviceTier: string | null;
  approvalPolicy: string;
  approvalsReviewer: string;
  sandbox: string;
  networkAccess: boolean | null;
  reasoningEffort: string | null;
};

export const DEFAULT_CODEX_APPROVAL_PROFILE: CodexApprovalProfile = "approve";
export const DEFAULT_CODEX_MODEL = "gpt-5.5";
export const DEFAULT_CODEX_REASONING_EFFORT: CodexReasoningEffort = "high";

export type CodexThreadStartSettingOverrides = {
  model?: string;
  reasoningEffort?: CodexReasoningEffort;
};

const CODEX_APPROVAL_PROFILE_SETTINGS: Record<CodexApprovalProfile, CodexThreadStartSettings> = {
  ask: {
    approvalProfile: "ask",
    approvalPolicy: "untrusted",
    approvalsReviewer: "user",
    sandbox: "workspace-write",
    networkAccess: true,
    model: DEFAULT_CODEX_MODEL,
    reasoningEffort: DEFAULT_CODEX_REASONING_EFFORT,
    ephemeral: false,
  },
  approve: {
    approvalProfile: "approve",
    approvalPolicy: "on-request",
    approvalsReviewer: "auto_review",
    sandbox: "workspace-write",
    networkAccess: true,
    model: DEFAULT_CODEX_MODEL,
    reasoningEffort: DEFAULT_CODEX_REASONING_EFFORT,
    ephemeral: false,
  },
  full: {
    approvalProfile: "full",
    approvalPolicy: "never",
    approvalsReviewer: "user",
    sandbox: "danger-full-access",
    networkAccess: true,
    model: DEFAULT_CODEX_MODEL,
    reasoningEffort: DEFAULT_CODEX_REASONING_EFFORT,
    ephemeral: false,
  },
};

export type CodexThreadListRequestOptions = {
  cursor?: string | null;
  limit?: number;
  sortKey?: "created_at" | "updated_at" | "recency_at";
  sortDirection?: "asc" | "desc";
  archived?: boolean;
  searchTerm?: string;
  modelProviders?: string[];
};

export type CodexThreadReadRequestOptions = {
  includeTurns?: boolean;
};

export type CodexThreadTurnsListRequestOptions = {
  cursor?: string | null;
  limit?: number;
  sortDirection?: "asc" | "desc";
  itemsView?: "notLoaded" | "summary" | "full";
};

export type CodexThreadSummary = {
  id: string;
  name: string | null;
  preview: string;
  cwd: string | null;
  modelProvider: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  recencyAt: number | null;
  ephemeral: boolean;
  statusType: string;
};

export type CodexThreadListResult = {
  data: CodexThreadSummary[];
  nextCursor: string | null;
};

export type CodexThreadHistoryMessage = {
  messageId: string;
  role: "user" | "assistant";
  text: string;
  turnId: string;
  itemId: string;
};

export type CodexThreadReadResult = {
  thread: CodexThreadSummary;
  messages: CodexThreadHistoryMessage[];
};

export type CodexThreadTurnsListResult = {
  messages: CodexThreadHistoryMessage[];
  nextCursor: string | null;
  backwardsCursor: string | null;
};

export function createCodexInitializeRequest(
  id: CodexRpcId,
  version: string,
): CodexRpcRequest {
  return {
    id,
    method: "initialize",
    params: {
      clientInfo: {
        name: "vcode",
        title: "vcode",
        version,
      },
      capabilities: {
        requestAttestation: false,
        experimentalApi: true,
      },
    },
  };
}

export function createCodexInitializedNotification(): CodexRpcNotification {
  return {
    method: "initialized",
    params: {},
  };
}

export function codexThreadStartSettingsForProfile(
  profile: CodexApprovalProfile = DEFAULT_CODEX_APPROVAL_PROFILE,
  overrides: CodexThreadStartSettingOverrides = {},
): CodexThreadStartSettings {
  return {
    ...CODEX_APPROVAL_PROFILE_SETTINGS[profile],
    model: overrides.model ?? DEFAULT_CODEX_MODEL,
    reasoningEffort: overrides.reasoningEffort ?? DEFAULT_CODEX_REASONING_EFFORT,
  };
}

export function createCodexThreadStartRequest(
  id: CodexRpcId,
  cwd: string,
  settings: CodexThreadStartSettings = codexThreadStartSettingsForProfile(),
): CodexRpcRequest {
  const params: Record<string, unknown> = {
    ephemeral: settings.ephemeral,
    approvalPolicy: settings.approvalPolicy,
    approvalsReviewer: settings.approvalsReviewer,
    sandbox: settings.sandbox,
    personality: "pragmatic",
    serviceName: "vcode",
    config: {
      model_reasoning_effort: settings.reasoningEffort,
    },
  };
  if (settings.model) {
    params.model = settings.model;
  }

  if (cwd && cwd !== ".") {
    params.cwd = cwd;
  }

  return {
    id,
    method: "thread/start",
    params,
  };
}

export function createCodexThreadListRequest(
  id: CodexRpcId,
  options: CodexThreadListRequestOptions = {},
): CodexRpcRequest {
  const modelProviders = options.modelProviders ?? [];

  return {
    id,
    method: "thread/list",
    params: {
      cursor: options.cursor ?? null,
      limit: options.limit ?? 25,
      sortKey: options.sortKey ?? "recency_at",
      sortDirection: options.sortDirection ?? "desc",
      archived: options.archived ?? false,
      modelProviders,
      ...(options.searchTerm ? { searchTerm: options.searchTerm } : {}),
    },
  };
}

export function createCodexThreadReadRequest(
  id: CodexRpcId,
  threadId: string,
  options: CodexThreadReadRequestOptions = {},
): CodexRpcRequest {
  return {
    id,
    method: "thread/read",
    params: {
      threadId,
      includeTurns: options.includeTurns ?? true,
    },
  };
}

export function createCodexThreadTurnsListRequest(
  id: CodexRpcId,
  threadId: string,
  options: CodexThreadTurnsListRequestOptions = {},
): CodexRpcRequest {
  return {
    id,
    method: "thread/turns/list",
    params: {
      threadId,
      cursor: options.cursor ?? null,
      limit: options.limit ?? 20,
      sortDirection: options.sortDirection ?? "desc",
      itemsView: options.itemsView ?? "summary",
    },
  };
}

export function createCodexTurnStartRequest(
  id: CodexRpcId,
  threadId: string,
  text: string,
  settings?: CodexThreadStartSettings,
): CodexRpcRequest {
  const params: Record<string, unknown> = {
    threadId,
    input: [
      {
        type: "text",
        text,
      },
    ],
  };

  if (settings) {
    params.approvalPolicy = settings.approvalPolicy;
    params.approvalsReviewer = settings.approvalsReviewer;
    params.effort = settings.reasoningEffort;
    if (settings.model) {
      params.model = settings.model;
    }
  }

  return {
    id,
    method: "turn/start",
    params,
  };
}

export function encodeCodexRpcMessage(message: CodexRpcOutboundMessage): string {
  return `${JSON.stringify(message)}\n`;
}

export function parseCodexRpcStream(
  pending: string,
  chunk: string,
): CodexRpcParseResult {
  const combined = `${pending}${chunk}`;
  const lines = combined.split("\n");
  const nextPending = combined.endsWith("\n") ? "" : (lines.pop() ?? "");
  const completeLines = combined.endsWith("\n") ? lines.slice(0, -1) : lines;

  return {
    messages: completeLines
      .map((line) => line.endsWith("\r") ? line.slice(0, -1) : line)
      .filter((line) => line.trim().length > 0)
      .map(parseCodexRpcLine),
    pending: nextPending,
  };
}

export function summarizeCodexOutboundMessage(
  message: CodexRpcOutboundMessage,
): CodexRpcParsedMessage {
  const id = "id" in message ? message.id : null;
  const kind = "id" in message ? "request" : "notification";
  const method = typeof message.method === "string" ? message.method : "";

  return {
    kind,
    id,
    method,
    summary: summaryFor(kind, id, method, message),
    raw: JSON.stringify(message),
    value: message,
  };
}

export function codexThreadIdFromMessage(message: CodexRpcParsedMessage): string {
  if (message.kind !== "response" && message.kind !== "notification") {
    return "";
  }

  const value = message.value;
  const result = isRecord(value) ? value.result : undefined;
  const params = isRecord(value) ? value.params : undefined;
  const threadFromResult = threadIdFromContainer(result);
  if (threadFromResult) {
    return threadFromResult;
  }

  return threadIdFromContainer(params);
}

export function codexErrorMessageFromMessage(message: CodexRpcParsedMessage): string {
  if (message.kind !== "response" || !isRecord(message.value) || !isRecord(message.value.error)) {
    return "";
  }

  const error = message.value.error;
  return typeof error.message === "string" ? error.message : "Codex app-server request failed";
}

export function codexThreadListFromMessage(
  message: CodexRpcParsedMessage,
): CodexThreadListResult | null {
  if (message.kind !== "response" || !isRecord(message.value) || !isRecord(message.value.result)) {
    return null;
  }

  const result = message.value.result;
  if (!Array.isArray(result.data)) {
    return null;
  }

  return {
    data: result.data
      .map(threadSummaryFromValue)
      .filter((thread): thread is CodexThreadSummary => Boolean(thread)),
    nextCursor: typeof result.nextCursor === "string" ? result.nextCursor : null,
  };
}

export function codexThreadReadFromMessage(
  message: CodexRpcParsedMessage,
): CodexThreadReadResult | null {
  if (message.kind !== "response" || !isRecord(message.value) || !isRecord(message.value.result)) {
    return null;
  }

  const threadValue = message.value.result.thread;
  if (!isRecord(threadValue)) {
    return null;
  }

  const thread = threadSummaryFromValue(threadValue);
  if (!thread) {
    return null;
  }

  return {
    thread,
    messages: historyMessagesFromThread(threadValue),
  };
}

export function codexThreadTurnsListFromMessage(
  message: CodexRpcParsedMessage,
  options: Pick<CodexThreadTurnsListRequestOptions, "sortDirection"> = {},
): CodexThreadTurnsListResult | null {
  if (message.kind !== "response" || !isRecord(message.value) || !isRecord(message.value.result)) {
    return null;
  }

  const result = message.value.result;
  if (!Array.isArray(result.data)) {
    return null;
  }

  const turns = options.sortDirection === "desc"
    ? [...result.data].reverse()
    : result.data;

  return {
    messages: historyMessagesFromTurns(turns),
    nextCursor: typeof result.nextCursor === "string" ? result.nextCursor : null,
    backwardsCursor: typeof result.backwardsCursor === "string" ? result.backwardsCursor : null,
  };
}

export type CodexThreadActivity = {
  type: string;
  activeFlags: string[];
};

export function codexThreadActivityFromMessage(
  message: CodexRpcParsedMessage,
): CodexThreadActivity | null {
  if (message.kind === "notification" && message.method === "thread/status/changed") {
    return threadActivityFromStatusContainer(messageParams(message));
  }

  if (message.kind !== "response" && message.method !== "thread/started") {
    return null;
  }

  const value = message.value;
  const result = isRecord(value) ? value.result : undefined;
  const params = isRecord(value) ? value.params : undefined;
  return threadActivityFromThreadContainer(result)
    ?? threadActivityFromThreadContainer(params);
}

export type CodexTokenUsage = {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  modelContextWindow: number | null;
};

export function codexTokenUsageFromMessage(
  message: CodexRpcParsedMessage,
): CodexTokenUsage | null {
  if (message.kind !== "notification" || message.method !== "thread/tokenUsage/updated") {
    return null;
  }

  const params = messageParams(message);
  const tokenUsage = isRecord(params.tokenUsage) ? params.tokenUsage : null;
  const total = tokenUsage && isRecord(tokenUsage.total) ? tokenUsage.total : null;
  if (!total) {
    return null;
  }

  return {
    totalTokens: numberField(total, "totalTokens"),
    inputTokens: numberField(total, "inputTokens"),
    cachedInputTokens: numberField(total, "cachedInputTokens"),
    outputTokens: numberField(total, "outputTokens"),
    reasoningOutputTokens: numberField(total, "reasoningOutputTokens"),
    modelContextWindow: numberOrNull(tokenUsage.modelContextWindow),
  };
}

export function codexThreadRuntimeSettingsFromMessage(
  message: CodexRpcParsedMessage,
): CodexThreadRuntimeSettings | null {
  if (message.kind !== "response" && message.kind !== "notification") {
    return null;
  }

  const container = messageResultOrParams(message);
  if (!isRecord(container)) {
    return null;
  }

  const sandbox = sandboxModeFromValue(container.sandbox);
  const hasSettings = Boolean(
    firstStringField(container, ["model", "modelProvider", "approvalPolicy", "approvalsReviewer"])
      || sandbox,
  );
  if (!hasSettings) {
    return null;
  }

  return {
    model: stringField(container, "model"),
    modelProvider: stringField(container, "modelProvider"),
    serviceTier: stringOrNull(container.serviceTier),
    approvalPolicy: approvalPolicyLabel(container.approvalPolicy),
    approvalsReviewer: stringField(container, "approvalsReviewer"),
    sandbox,
    networkAccess: sandboxNetworkAccessFromValue(container.sandbox),
    reasoningEffort: stringOrNull(container.reasoningEffort),
  };
}

export function codexTurnIdFromMessage(message: CodexRpcParsedMessage): string {
  if (message.kind !== "response" && message.kind !== "notification") {
    return "";
  }

  const value = message.value;
  const result = isRecord(value) ? value.result : undefined;
  const params = isRecord(value) ? value.params : undefined;
  const turnFromResult = turnIdFromContainer(result);
  if (turnFromResult) {
    return turnFromResult;
  }

  return turnIdFromContainer(params);
}

export function isCodexTurnCompletedMessage(message: CodexRpcParsedMessage): boolean {
  return message.kind === "notification"
    && (message.method === "turn/completed" || message.method === "turn/finished");
}

export function isCodexTurnFailedMessage(message: CodexRpcParsedMessage): boolean {
  return message.kind === "notification"
    && (message.method === "turn/failed" || message.method === "turn/error");
}

export type CodexAgentTextDelta = {
  itemId: string;
  text: string;
};

export function codexAgentTextDeltaFromMessage(
  message: CodexRpcParsedMessage,
): CodexAgentTextDelta | null {
  if (
    message.kind !== "notification"
    || (
      message.method !== "item/agentMessage/delta"
      && message.method !== "item/assistantMessage/delta"
    )
  ) {
    return null;
  }

  const params = messageParams(message);
  const text = firstStringField(params, ["delta", "text", "content"]);
  if (!text) {
    return null;
  }

  return {
    itemId: agentItemIdFromContainer(params),
    text,
  };
}

export type CodexAgentFinalText = {
  itemId: string;
  text: string;
};

export function codexAgentFinalTextFromMessage(
  message: CodexRpcParsedMessage,
): CodexAgentFinalText | null {
  if (
    message.kind !== "notification"
    || message.method !== "item/completed"
  ) {
    return null;
  }

  const params = messageParams(message);
  const item = isRecord(params.item) ? params.item : params;
  const type = typeof item.type === "string" ? item.type : "";
  if (type && type !== "agentMessage" && type !== "assistantMessage") {
    return null;
  }

  const text = textFromMessageContainer(item);
  if (!text) {
    return null;
  }

  return {
    itemId: agentItemIdFromContainer(params),
    text,
  };
}

function parseCodexRpcLine(line: string): CodexRpcParsedMessage {
  try {
    const value = JSON.parse(line) as unknown;
    return parsedMessageFromValue(value, line);
  } catch (error) {
    return {
      kind: "invalid",
      id: null,
      method: "",
      summary: error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON",
      raw: line,
      value: null,
    };
  }
}

function parsedMessageFromValue(value: unknown, raw: string): CodexRpcParsedMessage {
  if (!isRecord(value)) {
    return invalidMessage("Invalid JSON-RPC message", raw, value);
  }

  const id = rpcIdFromValue(value.id);
  const method = typeof value.method === "string" ? value.method : "";
  const hasResult = Object.hasOwn(value, "result");
  const hasError = Object.hasOwn(value, "error");
  let kind: CodexRpcParsedMessage["kind"];

  if (method && id !== null) {
    kind = "request";
  } else if (method) {
    kind = "notification";
  } else if (id !== null && (hasResult || hasError)) {
    kind = "response";
  } else {
    return invalidMessage("Invalid JSON-RPC message", raw, value);
  }

  return {
    kind,
    id,
    method,
    summary: summaryFor(kind, id, method, value),
    raw,
    value,
  };
}

function messageResultOrParams(message: CodexRpcParsedMessage): unknown {
  const value = message.value;
  if (!isRecord(value)) {
    return null;
  }

  if (isRecord(value.result)) {
    return value.result;
  }

  if (isRecord(value.params)) {
    return value.params;
  }

  return null;
}

function invalidMessage(
  summary: string,
  raw: string,
  value: unknown,
): CodexRpcParsedMessage {
  return {
    kind: "invalid",
    id: null,
    method: "",
    summary,
    raw,
    value,
  };
}

function summaryFor(
  kind: CodexRpcParsedMessage["kind"],
  id: CodexRpcId | null,
  method: string,
  value: unknown,
): string {
  if (kind === "request") {
    return `${method} #${id}`;
  }

  if (kind === "notification") {
    return method;
  }

  if (kind === "response") {
    const error = isRecord(value) ? value.error : undefined;
    if (isRecord(error)) {
      const message = typeof error.message === "string" ? error.message : "request failed";
      return `response #${id}: ${message}`;
    }

    return `response #${id}`;
  }

  return "Invalid JSON-RPC message";
}

function rpcIdFromValue(value: unknown): CodexRpcId | null {
  if (typeof value === "string" || typeof value === "number") {
    return value;
  }

  return null;
}

function threadIdFromContainer(value: unknown): string {
  if (!isRecord(value)) {
    return "";
  }

  const thread = value.thread;
  if (isRecord(thread) && typeof thread.id === "string") {
    return thread.id;
  }

  return typeof value.threadId === "string" ? value.threadId : "";
}

function threadSummaryFromValue(value: unknown): CodexThreadSummary | null {
  if (!isRecord(value) || typeof value.id !== "string") {
    return null;
  }

  const status = isRecord(value.status) ? value.status : {};
  return {
    id: value.id,
    name: typeof value.name === "string" ? value.name : null,
    preview: typeof value.preview === "string" ? value.preview : "",
    cwd: typeof value.cwd === "string" ? value.cwd : null,
    modelProvider: typeof value.modelProvider === "string" ? value.modelProvider : null,
    createdAt: numberOrNull(value.createdAt),
    updatedAt: numberOrNull(value.updatedAt),
    recencyAt: numberOrNull(value.recencyAt),
    ephemeral: value.ephemeral === true,
    statusType: typeof status.type === "string" ? status.type : "",
  };
}

function historyMessagesFromThread(thread: Record<string, unknown>): CodexThreadHistoryMessage[] {
  if (!Array.isArray(thread.turns)) {
    return [];
  }

  return historyMessagesFromTurns(thread.turns);
}

function historyMessagesFromTurns(turns: unknown[]): CodexThreadHistoryMessage[] {
  return turns.flatMap((turn, turnIndex) => historyMessagesFromTurn(turn, turnIndex));
}

function historyMessagesFromTurn(value: unknown, turnIndex: number): CodexThreadHistoryMessage[] {
  if (!isRecord(value)) {
    return [];
  }

  const turnId = typeof value.id === "string" ? value.id : "";
  const items = Array.isArray(value.items) ? value.items : [];
  return items
    .map((item, itemIndex) => historyMessageFromItem(item, turnId, turnIndex, itemIndex))
    .filter((message): message is CodexThreadHistoryMessage => Boolean(message));
}

function historyMessageFromItem(
  value: unknown,
  turnId: string,
  turnIndex: number,
  itemIndex: number,
): CodexThreadHistoryMessage | null {
  if (!isRecord(value)) {
    return null;
  }

  const type = typeof value.type === "string" ? value.type : "";
  const role = historyRoleFromItem(value, type);
  if (!role) {
    return null;
  }

  const text = textFromMessageContainer(value);
  if (!text) {
    return null;
  }

  const itemId = typeof value.id === "string" ? value.id : "";
  return {
    messageId: [
      turnId || `turn-${turnIndex + 1}`,
      itemId || `item-${itemIndex + 1}`,
      role,
    ].join(":"),
    role,
    text,
    turnId,
    itemId,
  };
}

function historyRoleFromItem(
  value: Record<string, unknown>,
  type: string,
): CodexThreadHistoryMessage["role"] | "" {
  if (type === "userMessage") {
    return "user";
  }

  if (type === "agentMessage" || type === "assistantMessage") {
    return "assistant";
  }

  if (value.role === "user") {
    return "user";
  }

  if (value.role === "assistant") {
    return "assistant";
  }

  return "";
}

function threadActivityFromThreadContainer(value: unknown): CodexThreadActivity | null {
  if (!isRecord(value)) {
    return null;
  }

  const thread = isRecord(value.thread) ? value.thread : value;
  return threadActivityFromStatusContainer(thread);
}

function threadActivityFromStatusContainer(value: unknown): CodexThreadActivity | null {
  if (!isRecord(value)) {
    return null;
  }

  const status = isRecord(value.status) ? value.status : value;
  const type = typeof status.type === "string" ? status.type : "";
  if (!type) {
    return null;
  }

  return {
    type,
    activeFlags: stringArray(status.activeFlags),
  };
}

function turnIdFromContainer(value: unknown): string {
  if (!isRecord(value)) {
    return "";
  }

  const turn = value.turn;
  if (isRecord(turn) && typeof turn.id === "string") {
    return turn.id;
  }

  return typeof value.turnId === "string" ? value.turnId : "";
}

function agentItemIdFromContainer(value: Record<string, unknown>): string {
  if (typeof value.itemId === "string") {
    return value.itemId;
  }

  const item = value.item;
  if (isRecord(item) && typeof item.id === "string") {
    return item.id;
  }

  return "";
}

function messageParams(message: CodexRpcParsedMessage): Record<string, unknown> {
  if (!isRecord(message.value) || !isRecord(message.value.params)) {
    return {};
  }

  return message.value.params;
}

function firstStringField(
  value: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const fieldValue = value[key];
    if (typeof fieldValue === "string") {
      return fieldValue;
    }
  }

  return "";
}

function stringField(value: Record<string, unknown>, key: string): string {
  return typeof value[key] === "string" ? value[key] : "";
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function approvalPolicyLabel(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (isRecord(value) && isRecord(value.granular)) {
    return "granular";
  }

  return "";
}

function sandboxModeFromValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (!isRecord(value) || typeof value.type !== "string") {
    return "";
  }

  switch (value.type) {
    case "readOnly":
      return "read-only";
    case "workspaceWrite":
      return "workspace-write";
    case "dangerFullAccess":
      return "danger-full-access";
    case "externalSandbox":
      return "external-sandbox";
    default:
      return value.type;
  }
}

function sandboxNetworkAccessFromValue(value: unknown): boolean | null {
  if (!isRecord(value)) {
    return null;
  }

  if (typeof value.networkAccess === "boolean") {
    return value.networkAccess;
  }

  return value.type === "dangerFullAccess" ? true : null;
}

function textFromMessageContainer(value: Record<string, unknown>): string {
  const direct = firstStringField(value, ["text", "message", "content"]);
  if (direct) {
    return direct;
  }

  const content = value.content;
  if (!Array.isArray(content)) {
    return "";
  }

  return content
    .map((part) => {
      if (typeof part === "string") {
        return part;
      }

      return isRecord(part) ? firstStringField(part, ["text", "content"]) : "";
    })
    .filter(Boolean)
    .join("");
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((entry): entry is string => typeof entry === "string");
}

function numberField(value: Record<string, unknown>, key: string): number {
  return numberOrNull(value[key]) ?? 0;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}
