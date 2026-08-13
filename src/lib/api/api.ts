import { Channel, invoke } from "@tauri-apps/api/core";

export const LARGE_FILE_WARN_BYTES = 5 * 1024 * 1024;
export const LARGE_FILE_INITIAL_WINDOW_BYTES = 32 * 1024;
export const LARGE_FILE_INCREMENT_BYTES = 32 * 1024;
export const LARGE_FILE_WINDOW_BYTES = 128 * 1024;
export const LARGE_FILE_PREFETCH_PAGES = 3;
export const STREAM_POLL_MS = 1000;
export const STREAM_READ_LIMIT_BYTES = 256 * 1024;
export const STREAM_BUFFER_LIMIT_BYTES = 2 * 1024 * 1024;

export type AppInfo = {
  name: string;
  version: string;
};

export type SshHost = {
  alias: string;
  source: string;
};

export type ConnectResult = {
  connectionId: string;
  hostAlias: string;
  rootPath: string;
};

export type ConnectAttemptResult = {
  attemptId: string;
};

export type ConnectAttemptFinished = {
  attemptId: string;
  hostAlias: string;
  status: "connected" | "failed" | "canceled";
  connectionId: string | null;
  rootPath: string | null;
  error: string | null;
};

export type RemoteCodexDetection = {
  found: boolean;
  path: string | null;
  source: string | null;
  version: string | null;
  appServerSupported: boolean;
  error: string | null;
};

export type AgentPhase = "starting" | "running" | "stopped" | "failed";

export type AgentOutputStream = "stdout" | "stderr";

export type AgentSnapshot = {
  agentId: string;
  connectionId: string;
  hostAlias: string;
  cwd: string;
  phase: AgentPhase;
  message: string;
};

export type AgentStarted = {
  agentId: string;
  snapshot: AgentSnapshot;
};

export type AgentOutput = {
  agentId: string;
  serial: number;
  stream: AgentOutputStream;
  data: string;
};

export type AgentOutputDrain = {
  agentId: string;
  outputs: AgentOutput[];
  snapshot: AgentSnapshot;
};

export type AgentExit = {
  agentId: string;
  code: number | null;
  message: string;
};

export type RemoteFileKind = "file" | "directory" | "symlink" | "other";

export type RemoteMetadata = {
  kind: RemoteFileKind;
  size: number;
  mtimeMs: number | null;
  permissions: number | null;
  uid: number | null;
  gid: number | null;
};

export type SaveConflictDetails = {
  expectedMetadata: RemoteMetadata;
  currentMetadata: RemoteMetadata;
};

export type CommandErrorResponse = {
  kind: string;
  message: string;
  details?: unknown;
};

export type RemoteEntry = {
  path: string;
  name: string;
  metadata: RemoteMetadata;
};

export type DeleteTaskPhase =
  | "queued"
  | "scanning"
  | "readyToDelete"
  | "deleting"
  | "completed"
  | "canceling"
  | "canceled"
  | "failed";

export type DeleteTaskProgress = {
  scannedEntries: number;
  plannedFiles: number;
  plannedDirectories: number;
  plannedSymlinks: number;
  deletedFiles: number;
  deletedDirectories: number;
  currentPath: string | null;
};

export type DeleteTaskSnapshot = {
  taskId: string;
  connectionId: string;
  rootPath: string;
  phase: DeleteTaskPhase;
  progress: DeleteTaskProgress;
  cancelRequested: boolean;
  error: string | null;
};

export type DeleteTaskStarted = {
  taskId: string;
  snapshot: DeleteTaskSnapshot;
};

export type DownloadEntryResult = {
  path: string;
  localPath: string;
  files: number;
  directories: number;
  symlinksSkipped: number;
  bytes: number;
};

export type DownloadTaskPhase =
  | "queued"
  | "downloading"
  | "completed"
  | "canceling"
  | "canceled"
  | "failed";

export type DownloadTaskProgress = {
  downloadedFiles: number;
  downloadedDirectories: number;
  skippedSymlinks: number;
  downloadedBytes: number;
  currentPath: string | null;
};

export type DownloadTaskSnapshot = {
  taskId: string;
  connectionId: string;
  rootPath: string;
  localPath: string | null;
  phase: DownloadTaskPhase;
  progress: DownloadTaskProgress;
  cancelRequested: boolean;
  error: string | null;
};

export type DownloadTaskStarted = {
  taskId: string;
  snapshot: DownloadTaskSnapshot;
};

export type TerminalPhase = "starting" | "running" | "stopped" | "failed";

export type TerminalSize = {
  cols: number;
  rows: number;
};

export type TerminalSnapshot = {
  terminalId: string;
  connectionId: string;
  hostAlias: string;
  size: TerminalSize;
  phase: TerminalPhase;
  message: string;
};

export type TerminalStarted = {
  terminalId: string;
  snapshot: TerminalSnapshot;
};

export type TerminalOutput = {
  terminalId: string;
  serial: number;
  data: string;
};

export type TerminalOutputDrain = {
  terminalId: string;
  outputs: TerminalOutput[];
  snapshot: TerminalSnapshot;
};

export type TerminalExit = {
  terminalId: string;
  code: number | null;
  message: string;
};

export type TextEncoding = "utf8" | "utf8Bom" | { other: { label: string } };

export type LineEnding = "lf" | "crlf" | "cr" | "mixed";

export type ConflictPolicy = "stop" | "overwrite";

export type OpenFileResult = {
  path: string;
  text: string;
  metadata: RemoteMetadata;
  encoding: TextEncoding;
  lineEnding: LineEnding;
};

export type FileWindowAnchor = "head" | "tail" | "offset";

export type RemoteIoPriority = "interactive" | "background";

export type FileWindowEncoding = "utf8" | "utf8Lossy";

export type FileWindowRequest = {
  path: { raw: string };
  anchor: FileWindowAnchor;
  offset: number | null;
  maxBytes: number;
};

export type FileWindowResult = {
  path: string;
  text: string;
  metadata: RemoteMetadata;
  startOffset: number;
  endOffset: number;
  encoding: FileWindowEncoding;
  hasPrevious: boolean;
  hasNext: boolean;
};

export type RemoteSnapshotRequest = {
  path: { raw: string };
  expectedSize: number;
  expectedMtimeMs: number | null;
  maxBytes: number;
};

export type RemoteByteRangeRequest = {
  path: { raw: string };
  offset: number;
  maxBytes: number;
  expectedSize: number;
  expectedMtimeMs: number | null;
  maxFileBytes: number;
};

export type RemoteWorkbookPreviewRequest = {
  path: { raw: string };
  expectedSize: number;
  expectedMtimeMs: number | null;
  maxBytes: number;
  sheetIndex: number;
  startRow: number;
  maxRows: number;
  maxColumns: number;
};

export type RemoteWorkbookPreviewResult = {
  sheetNames: string[];
  sheetIndex: number;
  sheetName: string;
  columns: string[];
  rows: string[][];
  startRow: number;
  nextRow: number;
  totalRows: number;
  totalColumns: number;
  hasNext: boolean;
  truncated: boolean;
};

export type RemoteNpyPreviewRequest = {
  path: { raw: string };
  expectedSize: number;
  expectedMtimeMs: number | null;
  maxFileBytes: number;
  rowAxis: number;
  columnAxis: number | null;
  fixedIndices: number[];
  startRow: number;
  maxRows: number;
  maxColumns: number;
};

export type RemoteNpyPreviewResult = {
  dtype: string;
  shape: number[];
  fortranOrder: boolean;
  dataOffset: number;
  rowAxis: number;
  columnAxis: number | null;
  fixedIndices: number[];
  columns: string[];
  rows: string[][];
  startRow: number;
  nextRow: number;
  totalRows: number;
  totalColumns: number;
  hasNext: boolean;
  truncated: boolean;
};

export type RemoteTorchPreviewRequest = {
  path: { raw: string };
  expectedSize: number;
  expectedMtimeMs: number | null;
  maxFileBytes: number;
};

export type RemoteTorchValueNode = {
  id: number;
  parentId: number | null;
  key: string;
  kind: string;
  typeName: string;
  summary: string;
  childCount: number;
  dtype: string | null;
  shape: number[];
  stride: number[];
  storageKey: string | null;
  storageSize: number | null;
  storageOffset: number | null;
  numel: number | null;
};

export type RemoteTorchPreviewResult = {
  format: "torchZip" | "legacyPickle" | "zip" | "unknown";
  fileSize: number;
  archiveRoot: string | null;
  storageCount: number;
  storageBytes: number;
  hasDataPickle: boolean;
  valueNodes: RemoteTorchValueNode[];
  valueTruncated: boolean;
  valueError: string | null;
  truncated: boolean;
  message: string;
};

export type RemoteTorchTensorPreviewRequest = {
  path: { raw: string };
  expectedSize: number;
  expectedMtimeMs: number | null;
  nodeId: number;
  rowAxis: number;
  columnAxis: number | null;
  fixedIndices: number[];
  startRow: number;
  maxRows: number;
  maxColumns: number;
};

export type RemoteTorchTensorPreviewResult = {
  nodeId: number;
  dtype: string;
  shape: number[];
  rowAxis: number;
  columnAxis: number | null;
  fixedIndices: number[];
  columns: string[];
  rows: string[][];
  startRow: number;
  nextRow: number;
  totalRows: number;
  totalColumns: number;
  hasNext: boolean;
  truncated: boolean;
};

export type SaveRequest = {
  path: { raw: string };
  text: string;
  expectedMetadata: RemoteMetadata;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  conflictPolicy: ConflictPolicy;
};

export type SaveResult = {
  metadata: RemoteMetadata;
};

export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_info");
}

export async function listSshHosts(): Promise<SshHost[]> {
  return invoke<SshHost[]>("list_ssh_hosts");
}

export async function connectHost(hostAlias: string): Promise<ConnectResult> {
  return invoke<ConnectResult>("connect_host", { hostAlias });
}

export async function startConnectHost(hostAlias: string): Promise<ConnectAttemptResult> {
  return invoke<ConnectAttemptResult>("start_connect_host", { hostAlias });
}

export async function runConnectHost(attemptId: string): Promise<ConnectAttemptFinished> {
  return invoke<ConnectAttemptFinished>("run_connect_host", { attemptId });
}

export async function cancelConnectHost(attemptId: string): Promise<boolean> {
  return invoke<boolean>("cancel_connect_host", { attemptId });
}

export async function disconnectHost(connectionId: string): Promise<boolean> {
  return invoke<boolean>("disconnect_host", { connectionId });
}

export async function detectRemoteCodex(connectionId: string): Promise<RemoteCodexDetection> {
  return invoke<RemoteCodexDetection>("detect_remote_codex", { connectionId });
}

export async function startAgentSession(
  connectionId: string,
  cwd: string,
  outputChannel: Channel<AgentOutput>,
): Promise<AgentStarted> {
  return invoke<AgentStarted>("start_agent_session", {
    connectionId,
    cwd,
    outputChannel,
  });
}

export async function drainAgentOutput(
  agentId: string,
  afterSerial: number,
): Promise<AgentOutputDrain> {
  return invoke<AgentOutputDrain>("drain_agent_output", { agentId, afterSerial });
}

export async function writeAgentSession(agentId: string, data: string): Promise<boolean> {
  return invoke<boolean>("write_agent_session", { agentId, data });
}

export async function stopAgentSession(agentId: string): Promise<AgentSnapshot> {
  return invoke<AgentSnapshot>("stop_agent_session", { agentId });
}

export async function listDir(connectionId: string, path: string): Promise<RemoteEntry[]> {
  return invoke<RemoteEntry[]>("list_dir", { connectionId, path });
}

export async function createFile(
  connectionId: string,
  parent: string,
  name: string,
): Promise<RemoteEntry> {
  return invoke<RemoteEntry>("create_file", { connectionId, parent, name });
}

export async function createDir(
  connectionId: string,
  parent: string,
  name: string,
): Promise<RemoteEntry> {
  return invoke<RemoteEntry>("create_dir", { connectionId, parent, name });
}

export async function renameEntry(
  connectionId: string,
  path: string,
  newName: string,
): Promise<RemoteEntry> {
  return invoke<RemoteEntry>("rename_entry", { connectionId, path, newName });
}

export async function deleteEntry(
  connectionId: string,
  path: string,
): Promise<RemoteEntry> {
  return invoke<RemoteEntry>("delete_entry", { connectionId, path });
}

export async function downloadEntry(
  connectionId: string,
  path: string,
): Promise<DownloadEntryResult> {
  return invoke<DownloadEntryResult>("download_entry", { connectionId, path });
}

export async function startDownloadEntry(
  connectionId: string,
  path: string,
): Promise<DownloadTaskStarted> {
  return invoke<DownloadTaskStarted>("start_download_entry", { connectionId, path });
}

export async function getDownloadTask(taskId: string): Promise<DownloadTaskSnapshot> {
  return invoke<DownloadTaskSnapshot>("get_download_task", { taskId });
}

export async function cancelDownloadTask(taskId: string): Promise<DownloadTaskSnapshot> {
  return invoke<DownloadTaskSnapshot>("cancel_download_task", { taskId });
}

export async function dismissDownloadTask(taskId: string): Promise<boolean> {
  return invoke<boolean>("dismiss_download_task", { taskId });
}

export async function openDownloadFolder(localPath: string): Promise<boolean> {
  return invoke<boolean>("open_download_folder", { localPath });
}

export async function startDeleteEntry(
  connectionId: string,
  path: string,
): Promise<DeleteTaskStarted> {
  return invoke<DeleteTaskStarted>("start_delete_entry", { connectionId, path });
}

export async function confirmDeleteTask(taskId: string): Promise<DeleteTaskSnapshot> {
  return invoke<DeleteTaskSnapshot>("confirm_delete_task", { taskId });
}

export async function getDeleteTask(taskId: string): Promise<DeleteTaskSnapshot> {
  return invoke<DeleteTaskSnapshot>("get_delete_task", { taskId });
}

export async function cancelDeleteTask(taskId: string): Promise<DeleteTaskSnapshot> {
  return invoke<DeleteTaskSnapshot>("cancel_delete_task", { taskId });
}

export async function dismissDeleteTask(taskId: string): Promise<boolean> {
  return invoke<boolean>("dismiss_delete_task", { taskId });
}

export async function openFile(connectionId: string, path: string): Promise<OpenFileResult> {
  return invoke<OpenFileResult>("open_file", { connectionId, path });
}

export async function readFileWindow(
  connectionId: string,
  request: FileWindowRequest,
  priority: RemoteIoPriority = "interactive",
): Promise<FileWindowResult> {
  return invoke<FileWindowResult>("read_file_window", { connectionId, request, priority });
}

export async function readRemoteSnapshot(
  connectionId: string,
  request: RemoteSnapshotRequest,
): Promise<Uint8Array> {
  const bytes = await invoke<ArrayBuffer>("read_remote_snapshot", { connectionId, request });
  return new Uint8Array(bytes);
}

export async function readRemoteByteRange(
  connectionId: string,
  request: RemoteByteRangeRequest,
): Promise<Uint8Array> {
  const bytes = await invoke<ArrayBuffer>("read_remote_byte_range", { connectionId, request });
  return new Uint8Array(bytes);
}

export async function readWorkbookPreview(
  connectionId: string,
  request: RemoteWorkbookPreviewRequest,
): Promise<RemoteWorkbookPreviewResult> {
  return invoke<RemoteWorkbookPreviewResult>("read_workbook_preview", { connectionId, request });
}

export async function readNpyPreview(
  connectionId: string,
  request: RemoteNpyPreviewRequest,
): Promise<RemoteNpyPreviewResult> {
  return invoke<RemoteNpyPreviewResult>("read_npy_preview", { connectionId, request });
}

export async function readTorchPreview(
  connectionId: string,
  request: RemoteTorchPreviewRequest,
): Promise<RemoteTorchPreviewResult> {
  return invoke<RemoteTorchPreviewResult>("read_torch_preview", { connectionId, request });
}

export async function readTorchTensorPreview(
  connectionId: string,
  request: RemoteTorchTensorPreviewRequest,
): Promise<RemoteTorchTensorPreviewResult> {
  return invoke<RemoteTorchTensorPreviewResult>("read_torch_tensor_preview", {
    connectionId,
    request,
  });
}

export async function statPath(connectionId: string, path: string): Promise<RemoteMetadata> {
  return invoke<RemoteMetadata>("stat_path", { connectionId, path });
}

export async function saveFile(connectionId: string, request: SaveRequest): Promise<SaveResult> {
  return invoke<SaveResult>("save_file", { connectionId, request });
}

export async function startTerminal(
  connectionId: string,
  cwd: string,
  cols: number,
  rows: number,
  outputChannel: Channel<TerminalOutput>,
): Promise<TerminalStarted> {
  return invoke<TerminalStarted>("start_terminal", {
    connectionId,
    cwd,
    cols,
    rows,
    outputChannel,
  });
}

export async function getTerminal(terminalId: string): Promise<TerminalSnapshot> {
  return invoke<TerminalSnapshot>("get_terminal", { terminalId });
}

export async function drainTerminalOutput(
  terminalId: string,
  afterSerial: number,
): Promise<TerminalOutputDrain> {
  return invoke<TerminalOutputDrain>("drain_terminal_output", { terminalId, afterSerial });
}

export async function writeTerminal(terminalId: string, data: string): Promise<boolean> {
  return invoke<boolean>("write_terminal", { terminalId, data });
}

export async function resizeTerminal(
  terminalId: string,
  cols: number,
  rows: number,
): Promise<TerminalSnapshot> {
  return invoke<TerminalSnapshot>("resize_terminal", { terminalId, cols, rows });
}

export async function stopTerminal(terminalId: string): Promise<TerminalSnapshot> {
  return invoke<TerminalSnapshot>("stop_terminal", { terminalId });
}
