import type { RemoteMetadata } from "../api/api";

export type ActiveFileEffect =
  | { kind: "invalidateOpenFileRequests" }
  | { kind: "invalidateRemoteChangeChecks" }
  | { kind: "resetLargeFileStream" }
  | {
    kind: "resetLargeFileCache";
    metadata: RemoteMetadata | null;
    clearAutoFill: boolean;
  };
