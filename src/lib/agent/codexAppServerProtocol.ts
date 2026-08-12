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

export type CodexRpcResponse = {
  id: CodexRpcId;
  result?: unknown;
  error?: {
    code: number;
    message: string;
  };
};

export type CodexRpcOutboundMessage = CodexRpcRequest | CodexRpcNotification | CodexRpcResponse;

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

export type CodexThreadResumeRequestOptions = {
  initialTurnsLimit?: number;
  initialTurnsSortDirection?: "asc" | "desc";
  initialTurnsItemsView?: "notLoaded" | "summary" | "full";
};

export type CodexThreadForkRequestOptions = {
  beforeTurnId?: string;
  lastTurnId?: string;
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
  role: "user" | "assistant" | "tool";
  text: string;
  turnId: string;
  itemId: string;
  phase?: CodexAgentMessagePhase;
  tool?: CodexToolEvent;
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

export type CodexModelSummary = {
  id: string;
  model: string;
  displayName: string;
  description: string;
  hidden: boolean;
  isDefault: boolean;
  defaultReasoningEffort: string;
  supportedReasoningEfforts: string[];
};

export type CodexModelListResult = {
  data: CodexModelSummary[];
  nextCursor: string | null;
};

export type CodexModelListRequestOptions = {
  cursor?: string | null;
  limit?: number;
  includeHidden?: boolean;
};

export type CodexApprovalRequestKind =
  | "command"
  | "fileChange"
  | "permissions"
  | "legacyExec"
  | "legacyPatch";

export type CodexApprovalRequest = {
  requestId: string;
  rpcId: CodexRpcId;
  method: string;
  kind: CodexApprovalRequestKind;
  title: string;
  subject: string;
  reason: string;
  cwd: string;
  details: string[];
  canApproveForSession: boolean;
  params: unknown;
};

export type CodexApprovalDecision = "approve" | "approveForSession" | "deny";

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

export function createCodexThreadResumeRequest(
  id: CodexRpcId,
  threadId: string,
  settings: CodexThreadStartSettings = codexThreadStartSettingsForProfile(),
  options: CodexThreadResumeRequestOptions = {},
): CodexRpcRequest {
  const params: Record<string, unknown> = {
    threadId,
    excludeTurns: true,
    approvalPolicy: settings.approvalPolicy,
    approvalsReviewer: settings.approvalsReviewer,
    sandbox: settings.sandbox,
    personality: "pragmatic",
    config: {
      model_reasoning_effort: settings.reasoningEffort,
    },
    initialTurnsPage: {
      limit: options.initialTurnsLimit ?? 20,
      sortDirection: options.initialTurnsSortDirection ?? "desc",
      itemsView: options.initialTurnsItemsView ?? "summary",
    },
  };
  if (settings.model) {
    params.model = settings.model;
  }

  return {
    id,
    method: "thread/resume",
    params,
  };
}

export function createCodexThreadForkRequest(
  id: CodexRpcId,
  threadId: string,
  settings: CodexThreadStartSettings = codexThreadStartSettingsForProfile(),
  options: CodexThreadForkRequestOptions = {},
): CodexRpcRequest {
  const params: Record<string, unknown> = {
    threadId,
    excludeTurns: true,
    approvalPolicy: settings.approvalPolicy,
    approvalsReviewer: settings.approvalsReviewer,
    sandbox: settings.sandbox,
    personality: "pragmatic",
    config: {
      model_reasoning_effort: settings.reasoningEffort,
    },
  };

  if (settings.model) {
    params.model = settings.model;
  }
  if (options.beforeTurnId) {
    params.beforeTurnId = options.beforeTurnId;
  }
  if (options.lastTurnId) {
    params.lastTurnId = options.lastTurnId;
  }

  return {
    id,
    method: "thread/fork",
    params,
  };
}

export function createCodexThreadRollbackRequest(
  id: CodexRpcId,
  threadId: string,
  numTurns = 1,
): CodexRpcRequest {
  return {
    id,
    method: "thread/rollback",
    params: {
      threadId,
      numTurns,
    },
  };
}

export function createCodexModelListRequest(
  id: CodexRpcId,
  options: CodexModelListRequestOptions = {},
): CodexRpcRequest {
  return {
    id,
    method: "model/list",
    params: {
      cursor: options.cursor ?? null,
      limit: options.limit ?? 50,
      includeHidden: options.includeHidden ?? false,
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

export function createCodexTurnInterruptRequest(
  id: CodexRpcId,
  threadId: string,
  turnId: string,
): CodexRpcRequest {
  return {
    id,
    method: "turn/interrupt",
    params: {
      threadId,
      turnId,
    },
  };
}

export function createCodexApprovalResponse(
  request: CodexApprovalRequest,
  decision: CodexApprovalDecision,
): CodexRpcResponse {
  switch (request.kind) {
    case "command":
      return {
        id: request.rpcId,
        result: {
          decision: commandExecutionDecisionFromChoice(request.params, decision),
        },
      };
    case "fileChange":
      return {
        id: request.rpcId,
        result: {
          decision: fileChangeDecisionFromChoice(decision),
        },
      };
    case "permissions":
      if (decision === "deny") {
        return createCodexApprovalDeniedResponse(request.rpcId);
      }

      return {
        id: request.rpcId,
        result: {
          permissions: grantedPermissionsFromRequest(request.params),
          scope: decision === "approveForSession" ? "session" : "turn",
          strictAutoReview: false,
        },
      };
    case "legacyExec":
    case "legacyPatch":
      return {
        id: request.rpcId,
        result: {
          decision: legacyApprovalDecisionFromChoice(decision),
        },
      };
    default:
      return createCodexApprovalDeniedResponse(request.rpcId);
  }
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
  const hasMethod = "method" in message && typeof message.method === "string";
  const kind = hasMethod ? (id === null ? "notification" : "request") : "response";
  const method = hasMethod ? message.method : "";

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

export function codexModelListFromMessage(
  message: CodexRpcParsedMessage,
): CodexModelListResult | null {
  if (message.kind !== "response" || !isRecord(message.value) || !isRecord(message.value.result)) {
    return null;
  }

  const result = message.value.result;
  if (!Array.isArray(result.data)) {
    return null;
  }

  return {
    data: result.data
      .map(modelSummaryFromValue)
      .filter((model): model is CodexModelSummary => Boolean(model)),
    nextCursor: typeof result.nextCursor === "string" ? result.nextCursor : null,
  };
}

export function codexApprovalRequestFromMessage(
  message: CodexRpcParsedMessage,
): CodexApprovalRequest | null {
  if (message.kind !== "request" || message.id === null) {
    return null;
  }

  const params = messageParams(message);
  switch (message.method) {
    case "item/commandExecution/requestApproval":
      return commandApprovalRequestFromParams(message.id, message.method, params);
    case "item/fileChange/requestApproval":
      return fileChangeApprovalRequestFromParams(message.id, message.method, params);
    case "item/permissions/requestApproval":
      return permissionsApprovalRequestFromParams(message.id, message.method, params);
    case "execCommandApproval":
      return legacyExecApprovalRequestFromParams(message.id, message.method, params);
    case "applyPatchApproval":
      return legacyPatchApprovalRequestFromParams(message.id, message.method, params);
    default:
      return null;
  }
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
  if (!tokenUsage || !total) {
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

export function codexTurnErrorFromMessage(message: CodexRpcParsedMessage): string {
  if (message.kind !== "notification") {
    return "";
  }

  const params = messageParams(message);
  const turn = isRecord(params.turn) ? params.turn : params;
  return firstStringField(turn, ["error", "message", "reason", "detail"])
    || (isRecord(turn.error) ? stringField(turn.error, "message") : "")
    || "Codex turn failed";
}

export function isCodexTurnInterruptedMessage(message: CodexRpcParsedMessage): boolean {
  if (message.kind !== "notification" || message.method !== "turn/completed") {
    return false;
  }

  const params = messageParams(message);
  const turn = isRecord(params.turn) ? params.turn : params;
  const status = firstStringField(turn, ["status", "state"]).toLowerCase();
  return ["interrupted", "cancelled", "canceled", "aborted", "stopped"].includes(status);
}

export type CodexAgentMessagePhase = "commentary" | "final_answer" | "unknown";

export type CodexAgentMessagePhaseEvent = {
  itemId: string;
  turnId: string;
  phase: CodexAgentMessagePhase;
};

export type CodexAgentTextDelta = CodexAgentMessagePhaseEvent & {
  itemId: string;
  text: string;
};

export type CodexReasoningEventStatus = "running" | "complete";
export type CodexReasoningEventMode = "start" | "append" | "replace";
export type CodexReasoningEvent = {
  itemId: string;
  turnId: string;
  text: string;
  status: CodexReasoningEventStatus;
  mode: CodexReasoningEventMode;
};

export function codexReasoningEventFromMessage(
  message: CodexRpcParsedMessage,
): CodexReasoningEvent | null {
  if (message.kind !== "notification") {
    return null;
  }

  const params = messageParams(message);
  const item = isRecord(params.item) ? params.item : null;
  const itemType = item ? stringField(item, "type") : "";
  const isReasoningItem = itemType === "reasoning";
  const isDelta = [
    "item/reasoning/summaryTextDelta",
    "item/reasoning/textDelta",
    "item/reasoning/delta",
  ].includes(message.method);

  if (!isDelta && message.method !== "item/started" && message.method !== "item/completed") {
    return null;
  }
  if (!isDelta && !isReasoningItem) {
    return null;
  }

  const source = item ?? params;
  const text = isDelta
    ? firstStringField(params, ["delta", "text", "content"])
    : textFromReasoningItem(source);
  const status: CodexReasoningEventStatus = message.method === "item/completed"
    ? "complete"
    : "running";

  return {
    itemId: agentItemIdFromContainer(params) || (item ? stringField(item, "id") : "") || "reasoning-current",
    turnId: stringField(params, "turnId") || (item ? stringField(item, "turnId") : ""),
    text,
    status,
    mode: message.method === "item/completed" ? "replace" : isDelta ? "append" : "start",
  };
}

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
    turnId: stringField(params, "turnId"),
    phase: agentMessagePhaseFromContainer(params),
    text,
  };
}

export function codexAgentMessagePhaseFromMessage(
  message: CodexRpcParsedMessage,
): CodexAgentMessagePhaseEvent | null {
  if (
    message.kind !== "notification"
    || (message.method !== "item/started" && message.method !== "item/completed")
  ) {
    return null;
  }

  const params = messageParams(message);
  const item = isRecord(params.item) ? params.item : null;
  const type = item ? stringField(item, "type") : "";
  if (type !== "agentMessage" && type !== "assistantMessage") {
    return null;
  }

  return {
    itemId: agentItemIdFromContainer(params),
    turnId: stringField(params, "turnId") || (item ? stringField(item, "turnId") : ""),
    phase: agentMessagePhaseFromContainer(params),
  };
}

export type CodexAgentFinalText = CodexAgentMessagePhaseEvent & {
  text: string;
};

export type CodexToolEventKind = "command" | "fileChange" | "diff" | "tool" | "contextCompaction";
export type CodexToolEventStatus = "running" | "complete" | "failed";
export type CodexToolEventMode = "start" | "append" | "replace";

export type CodexToolFileChange = {
  path: string;
  kind: string;
  additions: number;
  deletions: number;
  diff: string;
};

export type CodexToolEvent = {
  itemId: string;
  turnId: string;
  kind: CodexToolEventKind;
  title: string;
  subtitle: string;
  status: CodexToolEventStatus;
  body: string;
  language: string;
  mode: CodexToolEventMode;
  changes: CodexToolFileChange[];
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
    turnId: stringField(params, "turnId") || stringField(item, "turnId"),
    phase: agentMessagePhaseFromContainer(params),
    text,
  };
}

export function codexToolEventFromMessage(
  message: CodexRpcParsedMessage,
): CodexToolEvent | null {
  return codexToolEventsFromMessage(message)[0] ?? null;
}

export function codexToolEventsFromMessage(
  message: CodexRpcParsedMessage,
): CodexToolEvent[] {
  if (message.kind !== "notification") {
    return [];
  }

  if (message.method === "item/commandExecution/outputDelta") {
    const params = messageParams(message);
    const body = stringField(params, "delta");
    if (!body) {
      return [];
    }

    return [{
      itemId: agentItemIdFromContainer(params) || toolFallbackItemId(message, "command"),
      turnId: stringField(params, "turnId"),
      kind: "command",
      title: "Command output",
      subtitle: "",
      status: "running",
      body,
      language: "text",
      mode: "append",
      changes: [],
    }];
  }

  if (message.method === "item/fileChange/outputDelta") {
    const params = messageParams(message);
    const body = stringField(params, "delta");
    if (!body) {
      return [];
    }

    const changes = fileChangesFromUnifiedDiff(body);
    return [{
      itemId: agentItemIdFromContainer(params) || toolFallbackItemId(message, "fileChange"),
      turnId: stringField(params, "turnId"),
      kind: "fileChange",
      title: fileChangeTitle(changes),
      subtitle: fileChangeStatsLabel(changes),
      status: "running",
      body,
      language: "diff",
      mode: "append",
      changes,
    }];
  }

  if (message.method === "item/fileChange/patchUpdated") {
    const params = messageParams(message);
    const changes = fileChangesFromValue(params.changes);
    if (changes.length === 0) {
      return [];
    }

    return [{
      itemId: agentItemIdFromContainer(params) || toolFallbackItemId(message, "fileChange"),
      turnId: stringField(params, "turnId"),
      kind: "fileChange",
      title: fileChangeTitle(changes),
      subtitle: fileChangeStatsLabel(changes),
      status: "running",
      body: fileChangesDiff(changes),
      language: "diff",
      mode: "replace",
      changes,
    }];
  }

  if (message.method === "turn/diff/updated") {
    const params = messageParams(message);
    const diff = stringField(params, "diff");
    if (!diff) {
      return [];
    }

    const turnId = stringField(params, "turnId") || "current";
    const changes = fileChangesFromUnifiedDiff(diff);
    return [{
      itemId: `turn-diff:${turnId}`,
      turnId,
      kind: "diff",
      title: changes.length > 0 ? fileChangeTitle(changes) : "Working diff",
      subtitle: fileChangeStatsLabel(changes),
      status: "running",
      body: diff,
      language: "diff",
      mode: "replace",
      changes,
    }];
  }

  if (message.method === "turn/completed") {
    const params = messageParams(message);
    const turn = isRecord(params.turn) ? params.turn : null;
    const items = turn && Array.isArray(turn.items) ? turn.items : [];
    const turnId = turn ? stringField(turn, "id") : "";
    return items
      .map((item) => isRecord(item) ? toolEventFromThreadItem(item, "item/completed", turnId) : null)
      .filter((event): event is CodexToolEvent => Boolean(event));
  }

  if (message.method !== "item/started" && message.method !== "item/completed") {
    return [];
  }

  const params = messageParams(message);
  const item = isRecord(params.item) ? params.item : null;
  if (!item) {
    return [];
  }

  const event = toolEventFromThreadItem(item, message.method, stringField(params, "turnId"));
  return event ? [event] : [];
}

function toolEventFromThreadItem(
  item: Record<string, unknown>,
  method: string,
  turnId = "",
): CodexToolEvent | null {
  const type = stringField(item, "type");
  switch (type) {
    case "commandExecution":
      return commandToolEventFromItem(item, method, turnId);
    case "fileChange":
      return fileChangeToolEventFromItem(item, method, turnId);
    case "mcpToolCall":
      return mcpToolEventFromItem(item, method, turnId);
    case "dynamicToolCall":
      return dynamicToolEventFromItem(item, method, turnId);
    case "contextCompaction":
      return contextCompactionToolEventFromItem(item, method, turnId);
    default:
      return null;
  }
}

function contextCompactionToolEventFromItem(
  item: Record<string, unknown>,
  method: string,
  turnId: string,
): CodexToolEvent | null {
  const itemId = stringField(item, "id") || `context-compaction:${turnId || "current"}`;
  const status = toolStatusFromValue(item.status, method);
  return {
    itemId,
    turnId,
    kind: "contextCompaction",
    title: "Context automatically compacted",
    subtitle: statusLabel(status),
    status,
    body: "",
    language: "text",
    mode: method === "item/completed" ? "replace" : "start",
    changes: [],
  };
}

function commandToolEventFromItem(
  item: Record<string, unknown>,
  method: string,
  turnId: string,
): CodexToolEvent | null {
  const itemId = stringField(item, "id");
  if (!itemId) {
    return null;
  }

  const command = stringField(item, "command");
  const body = stringOrNull(item.aggregatedOutput) ?? "";
  if (!command && !body) {
    return null;
  }

  const cwd = stringField(item, "cwd");
  const status = toolStatusFromValue(item.status, method);
  const exitCode = numberOrNull(item.exitCode);
  const durationMs = numberOrNull(item.durationMs);
  const subtitle = [
    cwd,
    exitCode === null ? "" : `exit ${exitCode}`,
    durationMs === null ? "" : `${durationMs} ms`,
  ].filter(Boolean).join(" - ");

  return {
    itemId,
    turnId,
    kind: "command",
    title: command || "Command",
    subtitle,
    status,
    body,
    language: "text",
    mode: method === "item/completed" ? "replace" : "start",
    changes: [],
  };
}

function fileChangeToolEventFromItem(
  item: Record<string, unknown>,
  method: string,
  turnId: string,
): CodexToolEvent | null {
  const itemId = stringField(item, "id");
  if (!itemId) {
    return null;
  }

  const changes = fileChangesFromValue(item.changes);
  const summaries = fileChangeSummaries(changes);
  const diff = fileChangesDiff(changes);
  const status = toolStatusFromValue(item.status, method);
  return {
    itemId,
    turnId,
    kind: "fileChange",
    title: fileChangeTitle(changes),
    subtitle: summaries.length === 0
      ? statusLabel(status)
      : fileChangeStatsLabel(changes),
    status,
    body: diff || summaries.join("\n"),
    language: diff ? "diff" : "text",
    mode: method === "item/completed" ? "replace" : "start",
    changes,
  };
}

function mcpToolEventFromItem(
  item: Record<string, unknown>,
  method: string,
  turnId: string,
): CodexToolEvent | null {
  const itemId = stringField(item, "id");
  if (!itemId) {
    return null;
  }

  const server = stringField(item, "server");
  const tool = stringField(item, "tool");
  const status = toolStatusFromValue(item.status, method);
  return {
    itemId,
    turnId,
    kind: "tool",
    title: [server, tool].filter(Boolean).join(" / ") || "MCP tool",
    subtitle: statusLabel(status),
    status,
    body: prettyJson(firstPresentValue([item.result, item.error, item.arguments])),
    language: "json",
    mode: method === "item/completed" ? "replace" : "start",
    changes: [],
  };
}

function dynamicToolEventFromItem(
  item: Record<string, unknown>,
  method: string,
  turnId: string,
): CodexToolEvent | null {
  const itemId = stringField(item, "id");
  if (!itemId) {
    return null;
  }

  const namespace = stringOrNull(item.namespace) ?? "";
  const tool = stringField(item, "tool");
  const status = toolStatusFromValue(item.status, method);
  return {
    itemId,
    turnId,
    kind: "tool",
    title: [namespace, tool].filter(Boolean).join(" / ") || "Tool call",
    subtitle: statusLabel(status),
    status,
    body: prettyJson(firstPresentValue([item.contentItems, item.arguments])),
    language: "json",
    mode: method === "item/completed" ? "replace" : "start",
    changes: [],
  };
}

function toolFallbackItemId(
  message: CodexRpcParsedMessage,
  prefix: string,
): string {
  const params = messageParams(message);
  return `${prefix}:${stringField(params, "turnId") || "current"}`;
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

function modelSummaryFromValue(value: unknown): CodexModelSummary | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = firstStringField(value, ["id", "model"]);
  const model = firstStringField(value, ["model", "id"]);
  if (!id && !model) {
    return null;
  }

  return {
    id: id || model,
    model: model || id,
    displayName: firstStringField(value, ["displayName", "name"]) || model || id,
    description: stringField(value, "description"),
    hidden: value.hidden === true,
    isDefault: value.isDefault === true,
    defaultReasoningEffort: stringField(value, "defaultReasoningEffort"),
    supportedReasoningEfforts: reasoningEffortsFromValue(value.supportedReasoningEfforts),
  };
}

function reasoningEffortsFromValue(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((entry) => {
      if (typeof entry === "string") {
        return entry;
      }

      return isRecord(entry) ? stringField(entry, "reasoningEffort") : "";
    })
    .filter(Boolean);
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
    .flatMap((item, itemIndex) => historyMessagesFromItem(item, turnId, turnIndex, itemIndex));
}

function historyMessagesFromItem(
  value: unknown,
  turnId: string,
  turnIndex: number,
  itemIndex: number,
): CodexThreadHistoryMessage[] {
  if (!isRecord(value)) {
    return [];
  }

  const tool = toolEventFromThreadItem(value, "item/completed", turnId);
  if (tool) {
    return [{
      messageId: [
        turnId || `turn-${turnIndex + 1}`,
        tool.itemId || `item-${itemIndex + 1}`,
        "tool",
      ].join(":"),
      role: "tool",
      text: tool.title,
      turnId,
      itemId: tool.itemId,
      tool,
    }];
  }

  const type = typeof value.type === "string" ? value.type : "";
  if (type === "reasoning") {
    const text = textFromReasoningItem(value);
    if (!text) {
      return [];
    }

    const itemId = typeof value.id === "string" ? value.id : "";
    return [{
      messageId: [
        turnId || `turn-${turnIndex + 1}`,
        itemId || `item-${itemIndex + 1}`,
        "reasoning",
      ].join(":"),
      role: "assistant",
      text,
      turnId,
      itemId,
      phase: "commentary",
    }];
  }

  const role = historyRoleFromItem(value, type);
  if (!role) {
    return [];
  }

  const text = textFromMessageContainer(value);
  if (!text) {
    return [];
  }

  const itemId = typeof value.id === "string" ? value.id : "";
  const phase = role === "assistant" ? agentMessagePhaseFromContainer(value) : "unknown";
  return [{
    messageId: [
      turnId || `turn-${turnIndex + 1}`,
      itemId || `item-${itemIndex + 1}`,
      role,
    ].join(":"),
    role,
    text,
    turnId,
    itemId,
    ...(phase !== "unknown" ? { phase } : {}),
  }];
}

function agentMessagePhaseFromContainer(
  value: Record<string, unknown>,
): CodexAgentMessagePhase {
  const item = isRecord(value.item) ? value.item : null;
  const phase = firstStringField(item ?? value, ["phase", "messagePhase"])
    || firstStringField(value, ["phase", "messagePhase"]);
  switch (phase) {
    case "commentary":
      return "commentary";
    case "final_answer":
    case "finalAnswer":
      return "final_answer";
    default:
      return "unknown";
  }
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

function commandApprovalRequestFromParams(
  rpcId: CodexRpcId,
  method: string,
  params: Record<string, unknown>,
): CodexApprovalRequest {
  const command = stringOrNull(params.command) ?? "";
  const cwd = stringOrNull(params.cwd) ?? "";
  const reason = stringOrNull(params.reason) ?? "";
  const networkContext = isRecord(params.networkApprovalContext)
    ? params.networkApprovalContext
    : null;
  const details = [
    cwd ? `CWD: ${cwd}` : "",
    reason ? `Reason: ${reason}` : "",
    networkContext && typeof networkContext.host === "string"
      ? `Network: ${networkContext.protocol ?? "unknown"} ${networkContext.host}`
      : "",
    ...commandActionLabels(params.commandActions),
  ].filter(Boolean);

  return {
    requestId: String(rpcId),
    rpcId,
    method,
    kind: "command",
    title: "Command Approval",
    subject: command || "Codex wants to run a command",
    reason,
    cwd,
    details,
    canApproveForSession: commandApprovalAvailableDecisions(params).includes("acceptForSession"),
    params,
  };
}

function fileChangeApprovalRequestFromParams(
  rpcId: CodexRpcId,
  method: string,
  params: Record<string, unknown>,
): CodexApprovalRequest {
  const grantRoot = stringOrNull(params.grantRoot) ?? "";
  const reason = stringOrNull(params.reason) ?? "";
  return {
    requestId: String(rpcId),
    rpcId,
    method,
    kind: "fileChange",
    title: "File Change Approval",
    subject: grantRoot || "Codex wants permission to change files",
    reason,
    cwd: "",
    details: [
      grantRoot ? `Root: ${grantRoot}` : "",
      reason ? `Reason: ${reason}` : "",
    ].filter(Boolean),
    canApproveForSession: true,
    params,
  };
}

function permissionsApprovalRequestFromParams(
  rpcId: CodexRpcId,
  method: string,
  params: Record<string, unknown>,
): CodexApprovalRequest {
  const cwd = stringOrNull(params.cwd) ?? "";
  const reason = stringOrNull(params.reason) ?? "";
  const permissions = isRecord(params.permissions) ? params.permissions : {};
  const details = [
    cwd ? `CWD: ${cwd}` : "",
    reason ? `Reason: ${reason}` : "",
    ...permissionLabels(permissions),
  ].filter(Boolean);

  return {
    requestId: String(rpcId),
    rpcId,
    method,
    kind: "permissions",
    title: "Permission Approval",
    subject: permissionSummary(permissions) || "Codex wants additional permissions",
    reason,
    cwd,
    details,
    canApproveForSession: true,
    params,
  };
}

function legacyExecApprovalRequestFromParams(
  rpcId: CodexRpcId,
  method: string,
  params: Record<string, unknown>,
): CodexApprovalRequest {
  const command = Array.isArray(params.command)
    ? params.command.filter((part): part is string => typeof part === "string").join(" ")
    : "";
  const cwd = stringOrNull(params.cwd) ?? "";
  const reason = stringOrNull(params.reason) ?? "";
  return {
    requestId: String(rpcId),
    rpcId,
    method,
    kind: "legacyExec",
    title: "Command Approval",
    subject: command || "Codex wants to run a command",
    reason,
    cwd,
    details: [
      cwd ? `CWD: ${cwd}` : "",
      reason ? `Reason: ${reason}` : "",
    ].filter(Boolean),
    canApproveForSession: true,
    params,
  };
}

function legacyPatchApprovalRequestFromParams(
  rpcId: CodexRpcId,
  method: string,
  params: Record<string, unknown>,
): CodexApprovalRequest {
  const fileChanges = isRecord(params.fileChanges) ? Object.keys(params.fileChanges) : [];
  const grantRoot = stringOrNull(params.grantRoot) ?? "";
  const reason = stringOrNull(params.reason) ?? "";
  return {
    requestId: String(rpcId),
    rpcId,
    method,
    kind: "legacyPatch",
    title: "Patch Approval",
    subject: fileChanges.length > 0
      ? `${fileChanges.length} file change${fileChanges.length === 1 ? "" : "s"}`
      : "Codex wants to apply a patch",
    reason,
    cwd: "",
    details: [
      grantRoot ? `Root: ${grantRoot}` : "",
      reason ? `Reason: ${reason}` : "",
      ...fileChanges.slice(0, 5).map((path) => `File: ${path}`),
      fileChanges.length > 5 ? `+${fileChanges.length - 5} more` : "",
    ].filter(Boolean),
    canApproveForSession: true,
    params,
  };
}

function toolStatusFromValue(
  value: unknown,
  method: string,
): CodexToolEventStatus {
  if (method === "item/started") {
    return "running";
  }

  if (value === "failed" || value === "declined") {
    return "failed";
  }

  if (value === "completed") {
    return "complete";
  }

  return method === "item/completed" ? "complete" : "running";
}

function statusLabel(status: CodexToolEventStatus) {
  switch (status) {
    case "running":
      return "running";
    case "failed":
      return "failed";
    case "complete":
      return "completed";
  }
}

function fileChangeTitle(changes: CodexToolFileChange[]): string {
  if (changes.length === 0) {
    return "File changes";
  }

  return `Edited ${changes.length} file${changes.length === 1 ? "" : "s"}`;
}

function fileChangeStatsLabel(changes: CodexToolFileChange[]): string {
  const additions = changes.reduce((total, change) => total + change.additions, 0);
  const deletions = changes.reduce((total, change) => total + change.deletions, 0);
  if (additions === 0 && deletions === 0) {
    return "";
  }

  return `+${additions} -${deletions}`;
}

function fileChangeSummaries(changes: CodexToolFileChange[]): string[] {
  return changes
    .map((change) => [change.kind, change.path].filter(Boolean).join(" "))
    .filter(Boolean);
}

function fileChangesFromValue(value: unknown): CodexToolFileChange[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((change) => {
      if (!isRecord(change)) {
        return null;
      }

      const kind = patchKindLabel(change.kind);
      const path = stringField(change, "path");
      const diff = stringField(change, "diff")
        || stringField(change, "unified_diff")
        || stringField(change, "content");
      const stats = diffStats(diff);
      return {
        path: path || "Unknown file",
        kind: kind || "update",
        additions: stats.additions,
        deletions: stats.deletions,
        diff,
      };
    })
    .filter((change): change is CodexToolFileChange => Boolean(change));
}

function patchKindLabel(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (isRecord(value)) {
    return stringField(value, "type") || "update";
  }

  return "";
}

function fileChangesFromUnifiedDiff(diff: string): CodexToolFileChange[] {
  if (!diff.trim()) {
    return [];
  }

  const chunks = splitUnifiedDiff(diff);
  return chunks
    .map((chunk) => {
      const stats = diffStats(chunk.diff);
      return {
        path: chunk.path,
        kind: chunk.kind,
        additions: stats.additions,
        deletions: stats.deletions,
        diff: chunk.diff,
      };
    })
    .filter((change) => change.path || change.diff);
}

function fileChangesDiff(changes: CodexToolFileChange[]): string {
  const parts = changes
    .map((change) => change.diff)
    .map((diff) => diff.trimEnd())
    .filter(Boolean)
    .join("\n");
  return parts ? `${parts}\n` : "";
}

function splitUnifiedDiff(diff: string): Array<{ path: string; kind: string; diff: string }> {
  const lines = diff.split("\n");
  const chunks: Array<{ path: string; kind: string; lines: string[] }> = [];
  let current: { path: string; kind: string; lines: string[] } | null = null;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      if (current) {
        chunks.push(current);
      }
      current = {
        path: pathFromDiffGitLine(line) || "Unknown file",
        kind: "update",
        lines: [line],
      };
      continue;
    }

    if (!current) {
      current = {
        path: "",
        kind: "update",
        lines: [],
      };
    }

    current.lines.push(line);
    if (line.startsWith("+++ ")) {
      const path = pathFromDiffMarkerLine(line);
      if (path) {
        current.path = path;
      }
    } else if (line.startsWith("--- ") && !current.path) {
      const path = pathFromDiffMarkerLine(line);
      if (path) {
        current.path = path;
      }
    } else if (line.startsWith("new file mode")) {
      current.kind = "add";
    } else if (line.startsWith("deleted file mode")) {
      current.kind = "delete";
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks.map((chunk) => ({
    path: chunk.path || "Working tree",
    kind: chunk.kind,
    diff: chunk.lines.join("\n"),
  }));
}

function pathFromDiffGitLine(line: string): string {
  const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
  return match?.[2] || match?.[1] || "";
}

function pathFromDiffMarkerLine(line: string): string {
  const raw = line.slice(4).trim();
  if (!raw || raw === "/dev/null") {
    return "";
  }

  return raw.replace(/^[ab]\//, "");
}

function diffStats(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      additions += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      deletions += 1;
    }
  }

  return { additions, deletions };
}

function prettyJson(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (typeof value === "string") {
    return value;
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function firstPresentValue(values: unknown[]): unknown {
  return values.find((value) => value !== null && value !== undefined) ?? null;
}

function commandActionLabels(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.slice(0, 3).map((entry) => {
    if (!isRecord(entry)) {
      return "";
    }

    const type = stringField(entry, "type");
    const command = stringField(entry, "command");
    const path = stringOrNull(entry.path);
    if (!type && !command) {
      return "";
    }

    return `Action: ${[type, command, path].filter(Boolean).join(" ")}`;
  }).filter(Boolean);
}

function permissionSummary(permissions: Record<string, unknown>): string {
  const labels = permissionLabels(permissions);
  if (labels.length === 0) {
    return "";
  }

  return labels.map((label) => label.replace(/: .*/, "")).join(", ");
}

function permissionLabels(permissions: Record<string, unknown>): string[] {
  const labels: string[] = [];
  const network = isRecord(permissions.network) ? permissions.network : null;
  if (network && typeof network.enabled === "boolean") {
    labels.push(`Network: ${network.enabled ? "on" : "off"}`);
  }

  const fileSystem = isRecord(permissions.fileSystem) ? permissions.fileSystem : null;
  if (fileSystem) {
    const read = stringArray(fileSystem.read);
    const write = stringArray(fileSystem.write);
    if (read.length > 0) {
      labels.push(`Read: ${read.slice(0, 3).join(", ")}`);
    }
    if (write.length > 0) {
      labels.push(`Write: ${write.slice(0, 3).join(", ")}`);
    }
    if (Array.isArray(fileSystem.entries) && fileSystem.entries.length > 0) {
      labels.push(`File system entries: ${fileSystem.entries.length}`);
    }
  }

  return labels;
}

function commandExecutionDecisionFromChoice(
  params: unknown,
  decision: CodexApprovalDecision,
): unknown {
  if (decision === "deny") {
    return availableDecision(params, ["decline", "cancel"]) ?? "decline";
  }

  if (decision === "approveForSession") {
    return availableDecision(params, ["acceptForSession", "accept"]) ?? "acceptForSession";
  }

  return availableDecision(params, ["accept"]) ?? "accept";
}

function fileChangeDecisionFromChoice(decision: CodexApprovalDecision): string {
  if (decision === "deny") {
    return "decline";
  }

  return decision === "approveForSession" ? "acceptForSession" : "accept";
}

function legacyApprovalDecisionFromChoice(decision: CodexApprovalDecision): unknown {
  if (decision === "deny") {
    return {
      denied: {
        rejection: "Denied by user",
      },
    };
  }

  return decision === "approveForSession" ? "approved_for_session" : "approved";
}

function createCodexApprovalDeniedResponse(id: CodexRpcId): CodexRpcResponse {
  return {
    id,
    error: {
      code: -32000,
      message: "Denied by user",
    },
  };
}

function grantedPermissionsFromRequest(params: unknown): Record<string, unknown> {
  const permissions = isRecord(params) && isRecord(params.permissions)
    ? params.permissions
    : {};
  const granted: Record<string, unknown> = {};

  if (isRecord(permissions.network)) {
    granted.network = permissions.network;
  }
  if (isRecord(permissions.fileSystem)) {
    granted.fileSystem = permissions.fileSystem;
  }

  return granted;
}

function availableDecision(params: unknown, candidates: string[]): string | null {
  const available = commandApprovalAvailableDecisions(params);
  if (available.length === 0) {
    return null;
  }

  return candidates.find((candidate) => available.includes(candidate)) ?? null;
}

function commandApprovalAvailableDecisions(params: unknown): string[] {
  if (!isRecord(params) || !Array.isArray(params.availableDecisions)) {
    return [];
  }

  return params.availableDecisions.filter((entry): entry is string => typeof entry === "string");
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

function textFromReasoningItem(value: Record<string, unknown>): string {
  const direct = firstStringField(value, ["text", "content", "summary"]);
  if (direct) {
    return direct;
  }

  const summary = value.summary;
  if (Array.isArray(summary)) {
    return summary
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        return isRecord(part)
          ? firstStringField(part, ["text", "content"])
          : "";
      })
      .filter(Boolean)
      .join("\n");
  }

  return "";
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
