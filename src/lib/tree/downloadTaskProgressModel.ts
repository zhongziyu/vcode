import type { DownloadTaskSnapshot } from "../api/api";
import { formatBytes } from "../shared/format";

export function isDownloadTaskTerminal(snapshot: DownloadTaskSnapshot | null) {
  return Boolean(
    snapshot
      && ["completed", "canceled", "failed"].includes(snapshot.phase),
  );
}

export function canStopDownloadTask(snapshot: DownloadTaskSnapshot | null) {
  return Boolean(
    snapshot
      && ["queued", "downloading"].includes(snapshot.phase)
      && !snapshot.cancelRequested,
  );
}

export function downloadTaskProgressLabel(snapshot: DownloadTaskSnapshot | null) {
  if (!snapshot) {
    return "";
  }

  switch (snapshot.phase) {
    case "queued":
      return "Starting download...";
    case "downloading":
      return `Downloading ${formatDownloadTaskProgress(snapshot)}`;
    case "canceling":
      return `Stopping download... ${formatDownloadTaskProgress(snapshot)}`;
    case "completed":
      return `Downloaded ${formatDownloadTaskProgress(snapshot)}`;
    case "canceled":
      return `Stopped download at ${formatDownloadTaskProgress(snapshot)}`;
    case "failed":
      return "Download failed";
  }
}

export function downloadTaskCompletionLabel(snapshot: DownloadTaskSnapshot) {
  const target = snapshot.localPath ? ` to ${snapshot.localPath}` : "";

  if (snapshot.phase === "completed") {
    return `Downloaded ${formatDownloadTaskProgress(snapshot)}${target}`;
  }

  if (snapshot.phase === "canceled") {
    return `Stopped download at ${formatDownloadTaskProgress(snapshot)}${target}`;
  }

  if (snapshot.phase === "failed") {
    return snapshot.error || "Download failed";
  }

  return downloadTaskProgressLabel(snapshot);
}

export function formatDownloadTaskProgress(snapshot: DownloadTaskSnapshot) {
  const parts = [formatBytes(snapshot.progress.downloadedBytes)];
  const files = snapshot.progress.downloadedFiles;
  const folders = snapshot.progress.downloadedDirectories;
  const skipped = snapshot.progress.skippedSymlinks;

  if (files > 0) {
    parts.push(`${files} file${files === 1 ? "" : "s"}`);
  }
  if (folders > 0) {
    parts.push(`${folders} folder${folders === 1 ? "" : "s"}`);
  }
  if (skipped > 0) {
    parts.push(`${skipped} symlink${skipped === 1 ? "" : "s"} skipped`);
  }
  if (snapshot.progress.currentPath && !isDownloadTaskTerminal(snapshot)) {
    parts.push(basenamePath(snapshot.progress.currentPath));
  }

  return parts.join(" | ");
}

function basenamePath(path: string) {
  const normalized = path.replace(/\/+$/g, "");
  return normalized.split("/").pop() || normalized || path;
}
