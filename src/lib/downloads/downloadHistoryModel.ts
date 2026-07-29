import type { DownloadTaskPhase, DownloadTaskSnapshot } from "../api/api";
import { formatBytes } from "../shared/format";

export const MAX_DOWNLOAD_HISTORY_ITEMS = 20;

export type DownloadRecord = {
  taskId: string;
  rootPath: string;
  localPath: string | null;
  phase: DownloadTaskPhase;
  bytes: number;
  files: number;
  directories: number;
  symlinksSkipped: number;
  updatedAt: number;
  error: string | null;
};

export function upsertDownloadRecord(
  records: DownloadRecord[],
  snapshot: DownloadTaskSnapshot,
  updatedAt = Date.now(),
  limit = MAX_DOWNLOAD_HISTORY_ITEMS,
): DownloadRecord[] {
  const record = downloadRecordFromSnapshot(snapshot, updatedAt);
  const next = [
    record,
    ...records.filter((item) => item.taskId !== record.taskId),
  ];

  return next.slice(0, Math.max(1, limit));
}

export function downloadRecordFromSnapshot(
  snapshot: DownloadTaskSnapshot,
  updatedAt = Date.now(),
): DownloadRecord {
  return {
    taskId: snapshot.taskId,
    rootPath: snapshot.rootPath,
    localPath: snapshot.localPath,
    phase: snapshot.phase,
    bytes: snapshot.progress.downloadedBytes,
    files: snapshot.progress.downloadedFiles,
    directories: snapshot.progress.downloadedDirectories,
    symlinksSkipped: snapshot.progress.skippedSymlinks,
    updatedAt,
    error: snapshot.error,
  };
}

export function isDownloadRecordActive(record: DownloadRecord) {
  return record.phase === "queued" || record.phase === "downloading" || record.phase === "canceling";
}

export function downloadRecordTitle(record: DownloadRecord) {
  return basenamePath(record.rootPath);
}

export function downloadRecordStatus(record: DownloadRecord) {
  switch (record.phase) {
    case "queued":
      return "Starting";
    case "downloading":
      return "Downloading";
    case "canceling":
      return "Stopping";
    case "completed":
      return "Done";
    case "canceled":
      return "Canceled";
    case "failed":
      return "Failed";
  }
}

export function downloadRecordMeta(record: DownloadRecord) {
  const parts = [formatBytes(record.bytes)];

  if (record.files > 0) {
    parts.push(`${record.files} file${record.files === 1 ? "" : "s"}`);
  }
  if (record.directories > 0) {
    parts.push(`${record.directories} folder${record.directories === 1 ? "" : "s"}`);
  }
  if (record.symlinksSkipped > 0) {
    parts.push(`${record.symlinksSkipped} symlink${record.symlinksSkipped === 1 ? "" : "s"} skipped`);
  }

  return parts.join(" | ");
}

export function downloadRecordDetail(record: DownloadRecord) {
  if (record.phase === "failed" && record.error) {
    return record.error;
  }

  return record.localPath || record.rootPath;
}

export function downloadRecordCanOpenFolder(record: DownloadRecord) {
  return Boolean(record.localPath);
}

export function downloadRecordTime(record: DownloadRecord) {
  const date = new Date(record.updatedAt);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function hasActiveDownload(records: DownloadRecord[]) {
  return records.some(isDownloadRecordActive);
}

function basenamePath(path: string) {
  const normalized = path.replace(/\/+$/g, "");
  return normalized.split("/").pop() || normalized || path;
}
