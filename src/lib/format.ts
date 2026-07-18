export function formatBytes(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }

  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

export function formatMetadataTime(mtimeMs: number | null) {
  if (mtimeMs === null || !Number.isFinite(mtimeMs)) {
    return "unknown";
  }

  const date = new Date(mtimeMs);
  if (Number.isNaN(date.getTime())) {
    return "unknown";
  }

  return date.toLocaleString();
}
