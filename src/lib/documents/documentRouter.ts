import type { RemoteEntry } from "../api/api";
import type { PreviewKind } from "../preview/previewTypes";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const TABLE_EXTENSIONS = new Set(["csv", "tsv"]);
const WORKBOOK_EXTENSIONS = new Set(["xls", "xlsx"]);
const ARRAY_EXTENSIONS = new Set(["npy"]);
const TORCH_EXTENSIONS = new Set(["pt", "pth", "bin"]);

export function previewKindForEntry(entry: RemoteEntry): PreviewKind | null {
  if (entry.metadata.kind !== "file") {
    return null;
  }

  const extension = remoteFileExtension(entry.name || entry.path);
  if (IMAGE_EXTENSIONS.has(extension)) {
    return "image";
  }
  if (ARRAY_EXTENSIONS.has(extension)) {
    return "array";
  }
  if (TORCH_EXTENSIONS.has(extension)) {
    return "torch";
  }
  return TABLE_EXTENSIONS.has(extension) || WORKBOOK_EXTENSIONS.has(extension)
    ? "table"
    : null;
}

export function isWorkbookEntry(entry: RemoteEntry) {
  return WORKBOOK_EXTENSIONS.has(remoteFileExtension(entry.name || entry.path));
}

export function tableDelimiterForEntry(entry: RemoteEntry): "," | "\t" {
  return remoteFileExtension(entry.name || entry.path) === "tsv" ? "\t" : ",";
}

export function remoteFileExtension(path: string) {
  const name = path.split("/").at(-1) ?? path;
  const dotIndex = name.lastIndexOf(".");
  return dotIndex > 0 && dotIndex < name.length - 1
    ? name.slice(dotIndex + 1).toLowerCase()
    : "";
}
