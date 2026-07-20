import type { FileWindowEncoding, FileWindowResult, RemoteMetadata } from "../api/api";
import { STREAM_READ_LIMIT_BYTES } from "../api/api";
import { appendStreamChunk } from "./largeFileModel";
import type { StreamBufferChunk } from "./largeFileTypes";

export type LargeFileStreamStopMode = "pause" | "reset";

export type LargeFileStreamState = {
  chunks: StreamBufferChunk[];
  metadata: RemoteMetadata | null;
  offset: number;
  bufferBytes: number;
  droppedBytes: number;
  skippedBytes: number;
  running: boolean;
  follow: boolean;
  polling: boolean;
  generation: number;
  encoding: FileWindowEncoding;
};

export type LargeFileStreamReadPlan = {
  pendingBytes: number;
  readStart: number;
  skippedBytes: number;
  shouldRead: boolean;
};

export function createLargeFileStreamState(): LargeFileStreamState {
  return {
    chunks: [],
    metadata: null,
    offset: 0,
    bufferBytes: 0,
    droppedBytes: 0,
    skippedBytes: 0,
    running: false,
    follow: true,
    polling: false,
    generation: 0,
    encoding: "utf8",
  };
}

export function startLargeFileStreamState(state: LargeFileStreamState): LargeFileStreamState {
  return {
    ...state,
    running: true,
    follow: true,
  };
}

export function stopLargeFileStreamState(
  state: LargeFileStreamState,
  mode: LargeFileStreamStopMode,
): LargeFileStreamState {
  const stopped = {
    ...state,
    running: false,
    polling: false,
    generation: state.generation + 1,
  };

  if (mode === "pause") {
    return stopped;
  }

  return {
    ...stopped,
    chunks: [],
    metadata: null,
    offset: 0,
    bufferBytes: 0,
    droppedBytes: 0,
    skippedBytes: 0,
    follow: true,
    encoding: "utf8",
  };
}

export function resumeLargeFileStreamState(state: LargeFileStreamState): LargeFileStreamState {
  return {
    ...state,
    running: true,
  };
}

export function setLargeFileStreamRunning(
  state: LargeFileStreamState,
  running: boolean,
): LargeFileStreamState {
  return {
    ...state,
    running,
    polling: running ? state.polling : false,
  };
}

export function setLargeFileStreamFollow(
  state: LargeFileStreamState,
  follow: boolean,
): LargeFileStreamState {
  return {
    ...state,
    follow,
  };
}

export function setLargeFileStreamPolling(
  state: LargeFileStreamState,
  polling: boolean,
): LargeFileStreamState {
  return {
    ...state,
    polling,
  };
}

export function setLargeFileStreamMetadata(
  state: LargeFileStreamState,
  metadata: RemoteMetadata,
): LargeFileStreamState {
  return {
    ...state,
    metadata,
  };
}

export function resetLargeFileStreamBuffer(
  state: LargeFileStreamState,
): LargeFileStreamState {
  return {
    ...state,
    chunks: [],
    bufferBytes: 0,
    droppedBytes: 0,
    skippedBytes: 0,
  };
}

export function resetLargeFileStreamForTruncate(
  state: LargeFileStreamState,
  metadata: RemoteMetadata,
): LargeFileStreamState {
  return {
    ...resetLargeFileStreamBuffer(state),
    metadata,
    offset: 0,
    encoding: "utf8",
  };
}

export function appendLargeFileStreamResult(
  state: LargeFileStreamState,
  result: FileWindowResult,
): LargeFileStreamState {
  const byteLength = Math.max(0, result.endOffset - result.startOffset);
  const nextBuffer = appendStreamChunk(
    {
      chunks: state.chunks,
      bufferBytes: state.bufferBytes,
      droppedBytes: state.droppedBytes,
    },
    result.text,
    byteLength,
  );

  return {
    ...state,
    chunks: nextBuffer.chunks,
    metadata: result.metadata,
    offset: result.endOffset,
    bufferBytes: nextBuffer.bufferBytes,
    droppedBytes: nextBuffer.droppedBytes,
    encoding: mergeLargeFileStreamEncoding(state.encoding, result.encoding),
  };
}

export function addLargeFileStreamSkippedBytes(
  state: LargeFileStreamState,
  skippedBytes: number,
): LargeFileStreamState {
  const bytes = Math.max(0, skippedBytes);
  if (bytes <= 0) {
    return state;
  }

  return {
    ...state,
    skippedBytes: state.skippedBytes + bytes,
  };
}

export function createLargeFileStreamReadPlan({
  fileSize,
  offset,
  readLimitBytes = STREAM_READ_LIMIT_BYTES,
}: {
  fileSize: number;
  offset: number;
  readLimitBytes?: number;
}): LargeFileStreamReadPlan {
  const pendingBytes = Math.max(0, fileSize - offset);
  const readStart = pendingBytes > readLimitBytes
    ? Math.max(0, fileSize - readLimitBytes)
    : offset;

  return {
    pendingBytes,
    readStart,
    skippedBytes: Math.max(0, readStart - offset),
    shouldRead: pendingBytes > 0,
  };
}

export function mergeLargeFileStreamEncoding(
  current: FileWindowEncoding,
  next: FileWindowEncoding,
): FileWindowEncoding {
  return current === "utf8Lossy" || next === "utf8Lossy" ? "utf8Lossy" : "utf8";
}
