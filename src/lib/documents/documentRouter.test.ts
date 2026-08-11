import { describe, expect, it } from "vitest";
import type { RemoteEntry, RemoteMetadata } from "../api/api";
import {
  previewKindForEntry,
  remoteFileExtension,
  isWorkbookEntry,
  tableDelimiterForEntry,
} from "./documentRouter";

function entry(path: string, kind: RemoteMetadata["kind"] = "file"): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: {
      kind,
      size: 10,
      mtimeMs: 1_000,
      permissions: 0o644,
      uid: null,
      gid: null,
    },
  };
}

describe("documentRouter", () => {
  it("routes supported raster image extensions to the image preview", () => {
    for (const path of ["/work/a.png", "/work/a.JPG", "/work/a.jpeg", "/work/a.gif", "/work/a.webp"]) {
      expect(previewKindForEntry(entry(path))).toBe("image");
    }
  });

  it("routes CSV and TSV files to a table preview", () => {
    expect(previewKindForEntry(entry("/work/data.csv"))).toBe("table");
    expect(previewKindForEntry(entry("/work/data.tsv"))).toBe("table");
    expect(tableDelimiterForEntry(entry("/work/data.csv"))).toBe(",");
    expect(tableDelimiterForEntry(entry("/work/data.tsv"))).toBe("\t");
  });

  it("routes xls and xlsx files to the workbook table preview", () => {
    const workbook = entry("/work/report.XLSX");
    expect(previewKindForEntry(workbook)).toBe("table");
    expect(isWorkbookEntry(workbook)).toBe(true);
    expect(previewKindForEntry(entry("/work/report.xls"))).toBe("table");
    expect(isWorkbookEntry(entry("/work/report.xls"))).toBe(true);
  });

  it("routes NumPy arrays to the array preview", () => {
    expect(previewKindForEntry(entry("/work/data.npy"))).toBe("array");
  });

  it("routes PyTorch checkpoint candidates to the safe checkpoint preview", () => {
    for (const path of ["/work/model.pt", "/work/model.PTH", "/work/model.bin"]) {
      expect(previewKindForEntry(entry(path))).toBe("torch");
    }
  });

  it("keeps unsupported files and non-files out of Preview", () => {
    expect(previewKindForEntry(entry("/work/a.svg"))).toBeNull();
    expect(previewKindForEntry(entry("/work/a.py"))).toBeNull();
    expect(previewKindForEntry(entry("/work/a.png", "directory"))).toBeNull();
  });

  it("extracts only a real final extension", () => {
    expect(remoteFileExtension("/work/archive.TAR.GZ")).toBe("gz");
    expect(remoteFileExtension("/work/.env")).toBe("");
    expect(remoteFileExtension("/work/no-extension")).toBe("");
  });
});
