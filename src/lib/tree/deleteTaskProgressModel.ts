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
      return "Queued";
    case "scanning":
      return `Scanning... ${snapshot.progress.scannedEntries} entries`;
    case "readyToDelete":
      return `Ready to delete ${total} entries`;
    case "deleting":
      return `Deleting... ${deleted} / ${total}`;
    case "canceling":
      return total > 0 ? `Canceling... ${deleted} / ${total}` : "Canceling...";
    case "completed":
      return `Deleted ${total} entries`;
    case "canceled":
      return total > 0 ? `Canceled at ${deleted} / ${total}` : "Canceled";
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
