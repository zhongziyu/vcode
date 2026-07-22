import type { DeleteTaskSnapshot } from "../api/api";

export function isDeleteTaskTerminal(snapshot: DeleteTaskSnapshot | null) {
  return Boolean(
    snapshot
      && ["completed", "canceled", "failed"].includes(snapshot.phase),
  );
}

export function canCancelDeleteTask(snapshot: DeleteTaskSnapshot | null) {
  return canStopDeleteTask(snapshot) || canConfirmDeleteTask(snapshot);
}

export function canStopDeleteTask(snapshot: DeleteTaskSnapshot | null) {
  return Boolean(
    snapshot
      && ["queued", "scanning", "deleting"].includes(snapshot.phase)
      && !snapshot.cancelRequested,
  );
}

export function canConfirmDeleteTask(snapshot: DeleteTaskSnapshot | null) {
  return Boolean(
    snapshot
      && snapshot.phase === "readyToDelete"
      && !snapshot.cancelRequested,
  );
}

export function deleteTaskProgressLabel(snapshot: DeleteTaskSnapshot | null) {
  if (!snapshot) {
    return "";
  }

  const deleted = snapshot.progress.deletedFiles + snapshot.progress.deletedDirectories;

  switch (snapshot.phase) {
    case "queued":
      return "Starting delete task...";
    case "scanning":
      return snapshot.progress.scannedEntries > 0
        ? `Scanning top level... ${formatDeleteTaskTopLevelCounts(snapshot)}`
        : "Scanning top level...";
    case "readyToDelete":
      return `Ready. Top level: ${formatDeleteTaskTopLevelCounts(snapshot)}`;
    case "deleting":
      return deleted > 0 ? `Deleting... ${deleted} entries removed` : "Deleting...";
    case "canceling":
      return deleted > 0 ? `Stop requested... ${deleted} entries removed` : "Stop requested...";
    case "completed":
      return deleted > 0 ? `Deleted ${deleted} entries` : "Deleted";
    case "canceled":
      return deleted > 0 ? `Stopped after deleting ${deleted} entries` : "Stopped";
    case "failed":
      return "Failed";
  }
}

export function formatDeleteTaskTopLevelCounts(snapshot: DeleteTaskSnapshot) {
  const fileLikeCount = snapshot.progress.plannedFiles + snapshot.progress.plannedSymlinks;
  const folderCount = snapshot.progress.plannedDirectories;
  return `${fileLikeCount} files, ${folderCount} folders`;
}

export function deleteTaskPlannedTotal(snapshot: DeleteTaskSnapshot) {
  return (
    snapshot.progress.plannedFiles
    + snapshot.progress.plannedSymlinks
    + snapshot.progress.plannedDirectories
  );
}
