import { describe, expect, it } from "vitest";
import type { DownloadTaskPhase, DownloadTaskSnapshot } from "../api/api";
import {
  downloadRecordCanOpenFolder,
  downloadRecordDetail,
  downloadRecordMeta,
  downloadRecordStatus,
  downloadRecordTime,
  downloadRecordTitle,
  hasActiveDownload,
  isDownloadRecordActive,
  upsertDownloadRecord,
  type DownloadRecord,
} from "./downloadHistoryModel";

function snapshot(
  taskId: string,
  phase: DownloadTaskPhase,
  bytes = 1536,
): DownloadTaskSnapshot {
  return {
    taskId,
    connectionId: "connection-1",
    rootPath: "/work/output/app.log",
    localPath: "/home/me/Downloads/vcode/dev/app.log",
    phase,
    progress: {
      downloadedFiles: 1,
      downloadedDirectories: 0,
      skippedSymlinks: 1,
      downloadedBytes: bytes,
      currentPath: "/work/output/app.log",
    },
    cancelRequested: false,
    error: phase === "failed" ? "permission denied" : null,
  };
}

describe("downloadHistoryModel", () => {
  it("upserts newest records first and updates existing records", () => {
    let records = upsertDownloadRecord([], snapshot("task-1", "downloading", 100), 1000);
    records = upsertDownloadRecord(records, snapshot("task-2", "completed", 200), 2000);
    records = upsertDownloadRecord(records, snapshot("task-1", "completed", 300), 3000);

    expect(records.map((record) => record.taskId)).toEqual(["task-1", "task-2"]);
    expect(records[0].phase).toBe("completed");
    expect(records[0].bytes).toBe(300);
    expect(records[0].updatedAt).toBe(3000);
  });

  it("trims old records", () => {
    let records: DownloadRecord[] = [];
    for (let index = 0; index < 5; index += 1) {
      records = upsertDownloadRecord(records, snapshot(`task-${index}`, "completed"), index, 3);
    }

    expect(records.map((record) => record.taskId)).toEqual(["task-4", "task-3", "task-2"]);
  });

  it("formats records for the panel", () => {
    const [record] = upsertDownloadRecord([], snapshot("task-1", "downloading"), 60_000);

    expect(downloadRecordTitle(record)).toBe("app.log");
    expect(downloadRecordStatus(record)).toBe("Downloading");
    expect(downloadRecordMeta(record)).toBe("1.5 KiB | 1 file | 1 symlink skipped");
    expect(downloadRecordDetail(record)).toBe("/home/me/Downloads/vcode/dev/app.log");
    expect(downloadRecordCanOpenFolder(record)).toBe(true);
    expect(downloadRecordTime(record)).not.toBe("");
    expect(isDownloadRecordActive(record)).toBe(true);
    expect(hasActiveDownload([record])).toBe(true);
  });

  it("uses failure error as detail", () => {
    const [record] = upsertDownloadRecord([], snapshot("task-1", "failed"), 1000);

    expect(downloadRecordStatus(record)).toBe("Failed");
    expect(downloadRecordDetail(record)).toBe("permission denied");
    expect(isDownloadRecordActive(record)).toBe(false);
  });

  it("only opens containing folders for records with a local path", () => {
    const [record] = upsertDownloadRecord([], {
      ...snapshot("task-1", "failed"),
      localPath: null,
    }, 1000);

    expect(downloadRecordCanOpenFolder(record)).toBe(false);
  });
});
