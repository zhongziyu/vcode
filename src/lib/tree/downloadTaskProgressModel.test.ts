import { describe, expect, it } from "vitest";
import type { DownloadTaskPhase, DownloadTaskSnapshot } from "../api/api";
import {
  canStopDownloadTask,
  downloadTaskCompletionLabel,
  downloadTaskProgressLabel,
  isDownloadTaskTerminal,
} from "./downloadTaskProgressModel";

function snapshot(
  phase: DownloadTaskPhase,
  overrides: Partial<DownloadTaskSnapshot> = {},
): DownloadTaskSnapshot {
  return {
    taskId: "task-1",
    connectionId: "connection-1",
    rootPath: "/work/output/app.log",
    localPath: "/home/me/Downloads/vcode/dev/app.log",
    phase,
    progress: {
      downloadedFiles: 2,
      downloadedDirectories: 1,
      skippedSymlinks: 1,
      downloadedBytes: 1536,
      currentPath: "/work/output/app.log",
    },
    cancelRequested: false,
    error: null,
    ...overrides,
  };
}

describe("downloadTaskProgressModel", () => {
  it("formats active download progress", () => {
    expect(downloadTaskProgressLabel(snapshot("downloading"))).toBe(
      "Downloading 1.5 KiB | 2 files | 1 folder | 1 symlink skipped | app.log",
    );
  });

  it("formats terminal labels with destination", () => {
    expect(downloadTaskCompletionLabel(snapshot("completed"))).toBe(
      "Downloaded 1.5 KiB | 2 files | 1 folder | 1 symlink skipped to /home/me/Downloads/vcode/dev/app.log",
    );
    expect(downloadTaskCompletionLabel(snapshot("canceled"))).toBe(
      "Stopped download at 1.5 KiB | 2 files | 1 folder | 1 symlink skipped to /home/me/Downloads/vcode/dev/app.log",
    );
    expect(downloadTaskCompletionLabel(snapshot("failed", { error: "permission denied" }))).toBe(
      "permission denied",
    );
  });

  it("detects cancelable and terminal states", () => {
    expect(canStopDownloadTask(snapshot("queued"))).toBe(true);
    expect(canStopDownloadTask(snapshot("downloading"))).toBe(true);
    expect(canStopDownloadTask(snapshot("downloading", { cancelRequested: true }))).toBe(false);
    expect(canStopDownloadTask(snapshot("completed"))).toBe(false);

    expect(isDownloadTaskTerminal(snapshot("completed"))).toBe(true);
    expect(isDownloadTaskTerminal(snapshot("canceled"))).toBe(true);
    expect(isDownloadTaskTerminal(snapshot("failed"))).toBe(true);
    expect(isDownloadTaskTerminal(snapshot("downloading"))).toBe(false);
  });
});
