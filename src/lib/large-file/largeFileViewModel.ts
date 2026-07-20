import type { FileWindowEncoding, FileWindowResult, RemoteMetadata } from "../api/api";
import { formatBytes } from "../shared/format";
import {
  largeFileTotalPages,
  largeFileWindowByteLength,
} from "./largeFileModel";
import type {
  LargeFileScrollTarget,
  LargeViewMode,
  StreamBufferChunk,
} from "./largeFileTypes";

export type LargeFileViewerState = {
  result: FileWindowResult | null;
  busy: boolean;
  mode: LargeViewMode;
  pageIndex: number;
  totalPages: number;
  page: LargeFilePageViewState;
  stream: LargeFileStreamViewState;
  scrollTarget: LargeFileScrollTarget;
  scrollRequest: number;
};

export type LargeFilePageViewState = {
  hasResult: boolean;
  canHead: boolean;
  canPrevious: boolean;
  canNext: boolean;
  canTail: boolean;
  canRefresh: boolean;
  canStream: boolean;
  canEdit: boolean;
  windowSizeLabel: string;
  visibleRangeLabel: string;
  totalSizeLabel: string;
  encodingLabel: string;
};

export type LargeFileStreamViewState = {
  chunks: StreamBufferChunk[];
  running: boolean;
  follow: boolean;
  polling: boolean;
  bufferBytes: number;
  offset: number;
  droppedBytes: number;
  skippedBytes: number;
  encoding: FileWindowEncoding;
  statusLabel: string;
  pollingTitle: string;
  pollingAriaLabel: string;
  offsetLabel: string;
  bufferLabel: string;
  droppedLabel: string;
  skippedLabel: string;
  encodingLabel: string;
};

export type LargeFileViewerStateOptions = {
  result: FileWindowResult | null;
  busy: boolean;
  mode: LargeViewMode;
  pageIndex: number;
  metadata: RemoteMetadata | null;
  streamChunks: StreamBufferChunk[];
  streamRunning: boolean;
  streamFollow: boolean;
  streamPolling: boolean;
  streamBufferBytes: number;
  streamOffset: number;
  streamDroppedBytes: number;
  streamSkippedBytes: number;
  streamEncoding: FileWindowEncoding;
  scrollTarget: LargeFileScrollTarget;
  scrollRequest: number;
};

export function createLargeFileViewerState({
  result,
  busy,
  mode,
  pageIndex,
  metadata,
  streamChunks,
  streamRunning,
  streamFollow,
  streamPolling,
  streamBufferBytes,
  streamOffset,
  streamDroppedBytes,
  streamSkippedBytes,
  streamEncoding,
  scrollTarget,
  scrollRequest,
}: LargeFileViewerStateOptions): LargeFileViewerState {
  const totalPages = largeFileTotalPages(result?.metadata ?? metadata);

  return {
    result,
    busy,
    mode,
    pageIndex,
    totalPages,
    page: createLargeFilePageViewState(result, busy, pageIndex, totalPages),
    stream: createLargeFileStreamViewState({
      chunks: streamChunks,
      running: streamRunning,
      follow: streamFollow,
      polling: streamPolling,
      bufferBytes: streamBufferBytes,
      offset: streamOffset,
      droppedBytes: streamDroppedBytes,
      skippedBytes: streamSkippedBytes,
      encoding: streamEncoding,
    }),
    scrollTarget,
    scrollRequest,
  };
}

export function createLargeFilePageViewState(
  result: FileWindowResult | null,
  busy: boolean,
  pageIndex: number,
  totalPages: number,
): LargeFilePageViewState {
  const hasResult = Boolean(result);

  return {
    hasResult,
    canHead: hasResult && !busy && pageIndex > 1,
    canPrevious: hasResult && !busy && pageIndex > 1,
    canNext: hasResult && !busy && pageIndex < totalPages,
    canTail: hasResult && !busy && pageIndex < totalPages,
    canRefresh: hasResult && !busy,
    canStream: hasResult && !busy,
    canEdit: hasResult && !busy,
    windowSizeLabel: result ? formatBytes(largeFileWindowByteLength(result)) : "-",
    visibleRangeLabel: result ? `${formatBytes(result.startOffset)} - ${formatBytes(result.endOffset)}` : "-",
    totalSizeLabel: result ? formatBytes(result.metadata.size) : "-",
    encodingLabel: largeFileEncodingLabel(result?.encoding ?? "utf8"),
  };
}

export function createLargeFileStreamViewState({
  chunks,
  running,
  follow,
  polling,
  bufferBytes,
  offset,
  droppedBytes,
  skippedBytes,
  encoding,
}: {
  chunks: StreamBufferChunk[];
  running: boolean;
  follow: boolean;
  polling: boolean;
  bufferBytes: number;
  offset: number;
  droppedBytes: number;
  skippedBytes: number;
  encoding: FileWindowEncoding;
}): LargeFileStreamViewState {
  return {
    chunks,
    running,
    follow,
    polling,
    bufferBytes,
    offset,
    droppedBytes,
    skippedBytes,
    encoding,
    statusLabel: running ? "Stream running" : "Stream paused",
    pollingTitle: polling ? "Polling" : "Waiting",
    pollingAriaLabel: polling ? "Polling remote file" : "Waiting for next poll",
    offsetLabel: formatBytes(offset),
    bufferLabel: formatBytes(bufferBytes),
    droppedLabel: formatBytes(droppedBytes),
    skippedLabel: formatBytes(skippedBytes),
    encodingLabel: largeFileEncodingLabel(encoding),
  };
}

export function largeFileEncodingLabel(encoding: FileWindowEncoding) {
  return encoding === "utf8Lossy" ? "UTF-8 lossy" : "UTF-8";
}
