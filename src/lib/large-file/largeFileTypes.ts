export type ActiveMode = "empty" | "editor" | "largeView" | "preview";

export type FileOpenMode = "editor" | "largeView" | "cancel";

export type LargeViewMode = "page" | "stream";

export type LargeFileScrollTarget = "none" | "top" | "bottom" | "preserve";

export type LargeFileFillDirection = "before" | "after";

export type LargeFilePageRange = {
  startOffset: number;
  endOffset: number;
};

export type StreamBufferChunk = {
  text: string;
  bytes: number;
};

export type StreamBufferState = {
  chunks: StreamBufferChunk[];
  bufferBytes: number;
  droppedBytes: number;
};
