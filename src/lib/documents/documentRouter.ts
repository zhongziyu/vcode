import type { RemoteEntry } from "../api/api";
import type { PreviewKind } from "../preview/previewTypes";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

export function previewKindForEntry(entry: RemoteEntry): PreviewKind | null {
  if (entry.metadata.kind !== "file") {
    return null;
  }

  const extension = remoteFileExtension(entry.name || entry.path);
  return IMAGE_EXTENSIONS.has(extension) ? "image" : null;
}

export function remoteFileExtension(path: string) {
  const name = path.split("/").at(-1) ?? path;
  const dotIndex = name.lastIndexOf(".");
  return dotIndex > 0 && dotIndex < name.length - 1
    ? name.slice(dotIndex + 1).toLowerCase()
    : "";
}
