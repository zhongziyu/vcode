import type { DeleteTaskSnapshot } from "../api/api";

export function isDeleteTaskTerminal(snapshot: DeleteTaskSnapshot | null) {
  return Boolean(
    snapshot
      && ["completed", "canceled", "failed"].includes(snapshot.phase),
  );
}

export function canCancelDeleteTask(snapshot: DeleteTaskSnapshot | null) {
  return Boolean(
    snapshot
      && ["queued", "scanning", "readyToDelete", "deleting"].includes(snapshot.phase)
      && !snapshot.cancelRequested,
  );
}

export function deleteTaskProgressLabel(snapshot: DeleteTaskSnapshot | null) {
  if (!snapshot) {
    return "";
  }

  const total = deleteTaskPlannedTotal(snapshot);
  const deleted = snapshot.progress.deletedFiles + snapshot.progress.deletedDirectories;

  switch (snapshot.phase) {
    case "queued":
      return "Starting delete task...";
    case "scanning":
      return snapshot.progress.scannedEntries > 0
        ? `Scanning... ${snapshot.progress.scannedEntries} entries`
        : "Scanning...";
    case "readyToDelete":
      return `Ready to delete ${total} entries`;
    case "deleting":
      return total > 0 ? `Deleting... ${deleted} / ${total}` : "Deleting...";
    case "canceling":
      return total > 0 ? `Stop requested... ${deleted} / ${total}` : "Stop requested...";
    case "completed":
      return `Deleted ${total} entries`;
    case "canceled":
      return total > 0 ? `Stopped at ${deleted} / ${total}` : "Stopped";
    case "failed":
      return "Failed";
  }
}

export function deleteTaskPlannedTotal(snapshot: DeleteTaskSnapshot) {
  return (
    snapshot.progress.plannedFiles
    + snapshot.progress.plannedSymlinks
    + snapshot.progress.plannedDirectories
  );
}
