# Delete Task Workflow

Recursive delete is a correctness-sensitive operation. The current synchronous
`delete_entry` command is safe enough for small trees, but large output/log
directories need progress, cancellation, and clearer failure handling.

This document defines the task-based delete workflow that should replace the
synchronous command when the UI is ready.

## Goals

- Keep delete behavior observable for large directory trees.
- Allow cancellation before destructive work starts and between delete steps.
- Never recursively follow symlinks.
- Keep all remote safety checks in Rust, not in the frontend.
- Preserve the current simple right-click UX for small deletes.

## Non-Goals

- Transactional rollback. SFTP delete cannot be made atomic across a tree.
- Remote shell `rm -rf`. The MVP should continue using SFTP so behavior is
  bounded by the same connection and path model.
- Multi-select delete. That can be added later, after one-path recursive delete
  has enough safeguards.

## Current Behavior

Implemented now:

- `delete_entry(connectionId, path)` deletes files and symlinks directly.
- Directories are deleted recursively.
- Symlinks are removed as links and are never traversed.
- The backend rejects `/`, `.`, `..`, and paths containing `./` or `../`
  components.
- The frontend asks for confirmation and resolves dirty open sessions before
  calling the backend.
- Backend task commands exist for the next UI migration, but the file tree still
  calls the synchronous command.

Limitations:

- The UI waits for one command result.
- Task progress is emitted by the backend, but no frontend task surface consumes
  it yet.
- The current file tree delete button cannot cancel after delete starts.

## Backend Task Surface

Available Tauri commands:

```text
start_delete_entry(connectionId, path) -> DeleteTaskStarted
get_delete_task(taskId) -> DeleteTaskSnapshot
cancel_delete_task(taskId) -> DeleteTaskSnapshot
dismiss_delete_task(taskId) -> bool
```

Available event:

```text
delete_task_progress(DeleteTaskSnapshot)
```

The frontend can optimistically show the task dialog after `start_delete_entry`,
then update it from events. `get_delete_task` remains useful after missed events
or a WebView refresh.

## Task Phases

```text
queued
  |
  v
scanning
  |
  v
readyToDelete
  |
  v
deleting
  |
  +--> completed
  +--> canceling -> canceled
  +--> failed
```

`readyToDelete` is the boundary between non-destructive scanning and destructive
deletion. Cancellation requested during scanning should stop before anything is
deleted. Cancellation requested during deletion is best-effort and should stop
between individual SFTP delete requests.

## Progress Model

Track at least:

- `scannedEntries`
- `plannedFiles`
- `plannedDirectories`
- `plannedSymlinks`
- `deletedFiles`
- `deletedDirectories`
- `currentPath`

The UI should show:

- scanning phase: current path and scanned count
- ready phase: planned file/directory/symlink counts
- deleting phase: deleted count over planned count
- final phase: completed/canceled/failed message

## Recursive Delete Algorithm

Use a two-stage algorithm.

Stage 1 scans and validates:

```text
push root directory
while stack not empty:
  inspect path with symlink_metadata
  if file or symlink:
    add to file/link delete list
  if directory:
    add to directory delete list
    read children
    push child directories
    add child files/symlinks to file/link delete list
  if unsupported:
    fail before deleting anything
```

Stage 2 deletes:

```text
delete files and symlinks
delete directories in reverse discovery order
```

This keeps directories non-empty until their children are gone and avoids
following symlink targets.

## Cancellation Semantics

Cancellation cannot undo remote operations that already completed. It should
mean:

- before scan starts: task becomes `canceled`
- during scan: stop scanning and delete nothing
- during delete: stop before the next SFTP request and report partial progress

The final `canceled` snapshot should retain counters so the user can see whether
anything was deleted.

## Error Policy

Errors should be classified before they reach the UI. Avoid exposing raw SFTP
protocol strings such as language tags.

Examples:

```text
Delete failed for /work/output: read folder: permission denied
Delete failed for /work/output/file.log: delete file: not found
Delete failed for /work/output: delete folder: remote host returned Failure
```

The UI should show the concise message and keep the failed task visible until
the user dismisses it.

## Frontend Integration Plan

1. Keep the existing confirmation dialog.
2. After confirmation, call `start_delete_entry`.
3. Show a compact task surface near the status bar or as a modal for destructive
   progress.
4. Add a cancel button while the task is `queued`, `scanning`, `readyToDelete`,
   or `deleting`.
5. On `completed`, refresh the affected parent directory and remove open
   sessions under the deleted path.
6. On `failed` or `canceled`, refresh the parent directory but do not assume the
   target is gone.

## Backend Integration Plan

1. Store delete tasks in `AppState`.
2. Each task owns:
   - snapshot state
   - cancel token
   - spawned task handle
3. The spawned task emits progress snapshots after meaningful changes.
4. Task snapshots should be retained until the frontend dismisses them.
5. Disconnect should request cancellation for tasks under that connection and
   drop completed task snapshots when safe.
