import type { RemoteMetadata } from "../api/api";
import type { DelimitedParserState } from "./table/delimitedParser";

export type PreviewKind = "image" | "table";

export type ImageMimeType =
  | "image/png"
  | "image/jpeg"
  | "image/gif"
  | "image/webp";

export type ImagePreviewRecord = {
  kind: "image";
  sessionId: string;
  path: string;
  metadata: RemoteMetadata;
  phase: "loading" | "ready" | "failed";
  requestGeneration: number;
  mimeType: ImageMimeType | null;
  objectUrl: string;
  error: string;
};

export type TableDelimiter = "," | "\t";

export type TablePreviewRecord = {
  kind: "table";
  sessionId: string;
  path: string;
  metadata: RemoteMetadata;
  phase: "loading" | "ready" | "failed";
  requestGeneration: number;
  delimiter: TableDelimiter;
  columns: string[];
  rows: string[][];
  parserState: DelimitedParserState;
  nextOffset: number;
  loadedBytes: number;
  hasMore: boolean;
  truncated: boolean;
  error: string;
};

export type PreviewRecord = ImagePreviewRecord | TablePreviewRecord;

export type PreviewWorkspaceState = {
  generation: number;
  recordsBySessionId: Record<string, PreviewRecord>;
};
