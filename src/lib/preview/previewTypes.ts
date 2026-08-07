import type { RemoteMetadata } from "../api/api";

export type PreviewKind = "image";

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

export type PreviewRecord = ImagePreviewRecord;

export type PreviewWorkspaceState = {
  generation: number;
  recordsBySessionId: Record<string, PreviewRecord>;
};
