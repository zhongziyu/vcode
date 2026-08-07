import type { FileSession } from "../active-file/fileSession";
import type { FileWindowResult, LineEnding, TextEncoding } from "../api/api";
import type { LargeViewMode } from "../large-file/largeFileTypes";
import { largeFileTotalPages } from "../large-file/largeFileModel";
import { formatBytes } from "../shared/format";

export type StatusBarState = {
  hostText: string;
  pathText: string;
  metaText: string;
  statusText: string;
};

export type StatusBarStateOptions = {
  selectedHost: string;
  currentPath: string;
  entryCount: number;
  session: FileSession;
  largeViewMode: LargeViewMode;
  largeFileWindow: FileWindowResult | null;
  largeFilePageIndex: number;
  streamOffset: number;
  streamBufferBytes: number;
  status: string;
};

export function createStatusBarState({
  selectedHost,
  currentPath,
  entryCount,
  session,
  largeViewMode,
  largeFileWindow,
  largeFilePageIndex,
  streamOffset,
  streamBufferBytes,
  status,
}: StatusBarStateOptions): StatusBarState {
  return {
    hostText: selectedHost || "Disconnected",
    pathText: session.path ? `${session.dirty ? "* " : ""}${session.path}` : currentPath || "-",
    metaText: statusBarMetaText({
      entryCount,
      session,
      largeViewMode,
      largeFileWindow,
      largeFilePageIndex,
      streamOffset,
      streamBufferBytes,
    }),
    statusText: status,
  };
}

export function statusBarMetaText({
  entryCount,
  session,
  largeViewMode,
  largeFileWindow,
  largeFilePageIndex,
  streamOffset,
  streamBufferBytes,
}: Pick<
  StatusBarStateOptions,
  | "entryCount"
  | "session"
  | "largeViewMode"
  | "largeFileWindow"
  | "largeFilePageIndex"
  | "streamOffset"
  | "streamBufferBytes"
>) {
  if (!session.path || !session.metadata) {
    return `${entryCount} entries`;
  }

  if (session.mode === "largeView" && largeFileWindow) {
    return largeViewMode === "stream"
      ? `Stream | ${formatBytes(streamOffset)} | buffer ${formatBytes(streamBufferBytes)}`
      : `View ${largeFilePageIndex}/${largeFileTotalPages(session.metadata)} | ${formatBytes(session.metadata.size)}`;
  }

  if (session.mode === "preview") {
    return `Preview | ${formatBytes(session.metadata.size)}`;
  }

  return `${formatEncoding(session.encoding)} | ${formatLineEnding(session.lineEnding)} | ${formatBytes(session.metadata.size)}`;
}

export function formatEncoding(encoding: TextEncoding) {
  if (encoding === "utf8") {
    return "UTF-8";
  }

  if (encoding === "utf8Bom") {
    return "UTF-8 BOM";
  }

  return encoding.other.label;
}

export function formatLineEnding(lineEnding: LineEnding) {
  switch (lineEnding) {
    case "lf":
      return "LF";
    case "crlf":
      return "CRLF";
    case "cr":
      return "CR";
    case "mixed":
      return "Mixed";
  }
}
