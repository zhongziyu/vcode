export type ActiveMode = "empty" | "editor" | "largeView";

export type FileOpenMode = "editor" | "largeView" | "cancel";

export type LargeViewMode = "page" | "stream";

export type LargeFileScrollTarget = "none" | "top" | "bottom" | "preserve";

export type LargeFileFillDirection = "before" | "after";

export type LargeFilePageRange = {
  startOffset: number;
  endOffset: number;
};

export type StreamBufferState = {
  text: string;
  bufferBytes: number;
  droppedBytes: number;
};
