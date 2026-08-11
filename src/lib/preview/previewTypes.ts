import type {
  RemoteMetadata,
  RemoteTorchValueNode,
} from "../api/api";
import type { DelimitedParserState } from "./table/delimitedParser";

export type PreviewKind = "image" | "table" | "array" | "torch";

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
export type TableSource = "delimited" | "workbook";

export type TablePreviewRecord = {
  kind: "table";
  sessionId: string;
  path: string;
  metadata: RemoteMetadata;
  phase: "loading" | "ready" | "failed";
  requestGeneration: number;
  source: TableSource;
  delimiter: TableDelimiter;
  columns: string[];
  rows: string[][];
  parserState: DelimitedParserState | null;
  nextOffset: number;
  nextRow: number;
  loadedBytes: number;
  hasMore: boolean;
  truncated: boolean;
  error: string;
  sheetNames: string[];
  sheetIndex: number | null;
  totalRows: number | null;
  totalColumns: number | null;
};

export type ArrayPreviewRecord = {
  kind: "array";
  sessionId: string;
  path: string;
  metadata: RemoteMetadata;
  phase: "loading" | "ready" | "failed";
  requestGeneration: number;
  dtype: string;
  shape: number[];
  rowAxis: number;
  columnAxis: number | null;
  fixedIndices: number[];
  fortranOrder: boolean;
  dataOffset: number;
  columns: string[];
  rows: string[][];
  startRow: number;
  nextRow: number;
  totalRows: number;
  totalColumns: number;
  hasMore: boolean;
  truncated: boolean;
  error: string;
};

export type TorchPreviewRecord = {
  kind: "torch";
  sessionId: string;
  path: string;
  metadata: RemoteMetadata;
  phase: "loading" | "ready" | "failed";
  requestGeneration: number;
  format: "torchZip" | "legacyPickle" | "zip" | "unknown";
  archiveRoot: string | null;
  storageCount: number;
  storageBytes: number;
  hasDataPickle: boolean;
  valueNodes: RemoteTorchValueNode[];
  valueTruncated: boolean;
  valueError: string;
  tensorView: TorchTensorView | null;
  truncated: boolean;
  message: string;
  error: string;
};

export type TorchTensorView = {
  nodeId: number;
  phase: "loading" | "ready" | "failed";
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
  hasMore: boolean;
  truncated: boolean;
  error: string;
};

export type PreviewRecord = ImagePreviewRecord | TablePreviewRecord | ArrayPreviewRecord | TorchPreviewRecord;

export type PreviewWorkspaceState = {
  generation: number;
  recordsBySessionId: Record<string, PreviewRecord>;
};
