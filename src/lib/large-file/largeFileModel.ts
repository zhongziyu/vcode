import {
  LARGE_FILE_INCREMENT_BYTES,
  LARGE_FILE_PREFETCH_PAGES,
  LARGE_FILE_WINDOW_BYTES,
  STREAM_BUFFER_LIMIT_BYTES,
  type FileWindowResult,
  type RemoteMetadata,
} from "../api/api";
import type {
  LargeFileFillDirection,
  LargeFilePageRange,
  StreamBufferChunk,
  StreamBufferState,
} from "./largeFileTypes";

const streamTextEncoder = new TextEncoder();

export function largeFileTotalPages(metadata: RemoteMetadata | null) {
  if (!metadata) {
    return 1;
  }

  return Math.max(1, Math.ceil(metadata.size / LARGE_FILE_WINDOW_BYTES));
}

export function clampLargeFilePageIndex(pageIndex: number, metadata: RemoteMetadata) {
  const totalPages = largeFileTotalPages(metadata);
  if (!Number.isFinite(pageIndex)) {
    return 1;
  }

  return Math.min(totalPages, Math.max(1, Math.trunc(pageIndex)));
}

export function largeFilePageBounds(pageIndex: number, fileSize: number): LargeFilePageRange {
  const startOffset = Math.max(0, (pageIndex - 1) * LARGE_FILE_WINDOW_BYTES);
  const endOffset = Math.min(fileSize, startOffset + LARGE_FILE_WINDOW_BYTES);
  return { startOffset, endOffset };
}

export function largeFilePageIndexFromResult(result: FileWindowResult) {
  const pageIndex = result.endOffset > 0
    ? Math.ceil(result.endOffset / LARGE_FILE_WINDOW_BYTES)
    : 1;
  return clampLargeFilePageIndex(pageIndex, result.metadata);
}

export function largeFileWindowByteLength(result: FileWindowResult | null) {
  if (!result) {
    return 0;
  }

  return Math.max(0, result.endOffset - result.startOffset);
}

export function nextLargeFileFillBytes(
  result: FileWindowResult,
  direction: LargeFileFillDirection,
  pageIndex: number,
) {
  const remainingPageBytes = LARGE_FILE_WINDOW_BYTES - largeFileWindowByteLength(result);
  if (remainingPageBytes <= 0) {
    return 0;
  }

  const bounds = largeFilePageBounds(pageIndex, result.metadata.size);
  const remainingFileBytes = direction === "before"
    ? result.startOffset - bounds.startOffset
    : bounds.endOffset - result.endOffset;

  return Math.min(LARGE_FILE_INCREMENT_BYTES, remainingPageBytes, remainingFileBytes);
}

export function largeFileSnapshotKey(metadata: RemoteMetadata) {
  return `${metadata.size}:${metadata.mtimeMs ?? ""}`;
}

export function largeFileRangeKey(
  snapshot: string,
  path: string,
  startOffset: number,
  endOffset: number,
) {
  return `${snapshot}\0${path}\0${startOffset}\0${endOffset}`;
}

export function largeFilePageCacheKey(snapshot: string, path: string, pageIndex: number) {
  return `${snapshot}\0${path}\0page\0${pageIndex}`;
}

export function sameLargeFileRange(left: FileWindowResult, right: FileWindowResult) {
  return (
    left.path === right.path &&
    left.startOffset === right.startOffset &&
    left.endOffset === right.endOffset &&
    largeFileSnapshotKey(left.metadata) === largeFileSnapshotKey(right.metadata)
  );
}

export function mergeLargeFileWindows(
  chunk: FileWindowResult,
  current: FileWindowResult,
  direction: LargeFileFillDirection,
): FileWindowResult | null {
  if (
    chunk.path !== current.path ||
    largeFileSnapshotKey(chunk.metadata) !== largeFileSnapshotKey(current.metadata)
  ) {
    return null;
  }

  if (direction === "before") {
    if (chunk.endOffset !== current.startOffset) {
      return null;
    }

    return {
      ...current,
      text: `${chunk.text}${current.text}`,
      startOffset: chunk.startOffset,
      encoding: chunk.encoding === "utf8Lossy" || current.encoding === "utf8Lossy"
        ? "utf8Lossy"
        : "utf8",
      hasPrevious: chunk.hasPrevious,
    };
  }

  if (chunk.startOffset !== current.endOffset) {
    return null;
  }

  return {
    ...current,
    text: `${current.text}${chunk.text}`,
    endOffset: chunk.endOffset,
    encoding: chunk.encoding === "utf8Lossy" || current.encoding === "utf8Lossy"
      ? "utf8Lossy"
      : "utf8",
    hasNext: chunk.hasNext,
  };
}

export function adjacentLargeFilePageRanges(pageIndex: number, fileSize: number) {
  const ranges: LargeFilePageRange[] = [];
  const totalPages = Math.max(1, Math.ceil(fileSize / LARGE_FILE_WINDOW_BYTES));

  for (let page = 1; page <= LARGE_FILE_PREFETCH_PAGES; page += 1) {
    const beforePage = pageIndex - page;
    if (beforePage >= 1) {
      ranges.push(largeFilePageBounds(beforePage, fileSize));
    }

    const afterPage = pageIndex + page;
    if (afterPage <= totalPages) {
      ranges.push(largeFilePageBounds(afterPage, fileSize));
    }
  }

  return ranges;
}

export function appendStreamChunk(
  state: StreamBufferState,
  text: string,
  byteLength: number,
  limitBytes = STREAM_BUFFER_LIMIT_BYTES,
): StreamBufferState {
  const bytes = Math.max(0, byteLength);
  if (text.length === 0 && bytes === 0) {
    return state;
  }

  return trimStreamBuffer(
    {
      chunks: [...state.chunks, { text, bytes }],
      bufferBytes: state.bufferBytes + bytes,
      droppedBytes: state.droppedBytes,
    },
    limitBytes,
  );
}

export function trimStreamBuffer(
  state: StreamBufferState,
  limitBytes = STREAM_BUFFER_LIMIT_BYTES,
): StreamBufferState {
  if (state.bufferBytes <= limitBytes || state.chunks.length === 0) {
    return state;
  }

  let chunks = state.chunks.slice();
  let bufferBytes = state.bufferBytes;
  let droppedBytes = state.droppedBytes;

  while (chunks.length > 0 && bufferBytes > limitBytes) {
    const head = chunks[0];
    const excessBytes = bufferBytes - limitBytes;

    if (head.bytes <= excessBytes || head.text.length === 0 || head.bytes <= 0) {
      chunks = chunks.slice(1);
      bufferBytes = Math.max(0, bufferBytes - Math.max(0, head.bytes));
      droppedBytes += Math.max(0, head.bytes);
      continue;
    }

    const trimmed = trimStreamChunkHead(head, excessBytes);
    chunks = [{ text: trimmed.text, bytes: trimmed.bytes }, ...chunks.slice(1)];
    bufferBytes = Math.max(0, bufferBytes - trimmed.removedBytes);
    droppedBytes += trimmed.removedBytes;
  }

  return {
    chunks,
    bufferBytes,
    droppedBytes,
  };
}

function trimStreamChunkHead(chunk: StreamBufferChunk, bytesToRemove: number) {
  const estimatedChars = Math.ceil(bytesToRemove * chunk.text.length / chunk.bytes);
  let removeChars = Math.min(chunk.text.length, Math.max(1, estimatedChars));
  const newlineIndex = chunk.text.indexOf("\n", removeChars);
  if (newlineIndex >= 0) {
    removeChars = newlineIndex + 1;
  }

  const removed = chunk.text.slice(0, removeChars);
  const removedBytes = Math.min(chunk.bytes, streamTextEncoder.encode(removed).byteLength);

  return {
    text: chunk.text.slice(removeChars),
    bytes: Math.max(0, chunk.bytes - removedBytes),
    removedBytes,
  };
}
