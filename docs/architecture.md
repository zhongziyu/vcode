# vcode Architecture

## Overview

vcode is a local desktop app. It keeps the UI and editing state local, and uses
SSH/SFTP to interact with the remote server.

```text
+------------------------------+
| Tauri WebView Frontend       |
| - file tree                  |
| - editor tabs                |
| - Monaco editor              |
| - dialogs/status             |
+--------------+---------------+
               | Tauri commands/events
+--------------v---------------+
| Rust Core                    |
| - app state                  |
| - SSH sessions               |
| - RemoteFs abstraction       |
| - document model             |
| - save/conflict logic        |
| - error translation          |
+--------------+---------------+
               | OpenSSH / SFTP
+--------------v---------------+
| Remote Server                |
| - sshd                       |
| - SFTP subsystem             |
| - shell commands on demand   |
+------------------------------+
```

## Frontend Responsibilities

The frontend owns interactive UI state:

- selected connection
- visible file tree rows
- open tabs
- editor focus and cursor
- dirty markers
- dialogs and toasts
- keyboard shortcuts

It does not implement remote file safety. Save validation, conflict checks, and
remote atomic replacement are backend responsibilities.

Recommended frontend building blocks:

- Tauri WebView
- Svelte 5 or React
- TypeScript
- Monaco Editor
- TanStack Virtual or equivalent virtual list
- lucide icons

## Rust Core Responsibilities

The Rust core owns correctness-sensitive behavior:

- SSH session lifecycle
- SFTP handles
- remote path normalization
- remote directory listing
- remote file open pipeline
- binary and size protection
- encoding detection and conversion
- conflict detection
- atomic save implementation
- user-facing error classification
- logs and diagnostics

## Module Layout

Planned Rust module layout:

```text
src-tauri/src/
  main.rs
  app/
    mod.rs
    state.rs
    commands.rs
    events.rs
    errors.rs
  ssh/
    mod.rs
    config.rs
    session.rs
    command.rs
  remote_fs/
    mod.rs
    types.rs
    backend.rs
    openssh_backend.rs
    list.rs
    open.rs
    save.rs
    encoding.rs
    binary.rs
  document/
    mod.rs
    model.rs
    line_endings.rs
  search/
    mod.rs
    ripgrep.rs
```

Current frontend layout:

```text
src/
  App.svelte
  main.ts
  styles.css
  lib/
    active-file/
      fileSession.ts
      fileSessionRegistry.ts
      fileSessionFeedback.ts
      activeFileEffects.ts
    api/
      api.ts
    app/
      appOperation.ts
      appReactivity.test.ts
    connection/
      connectionWorkflow.ts
    directory/
      directorySession.ts
    dialogs/
      *Dialog.svelte
      types.ts
    editor/
      Editor.svelte
      EditorToolbar.svelte
      editorLiveText.ts
      editorToolbarModel.ts
    large-file/
      LargeFileViewer.svelte
      LargeFileToolbar.svelte
      largeFile*Model.ts
      largeFile*Controller.ts
      largeFile*Runner.ts
      largeFileLoadPlan.ts
      largeFileTypes.ts
    open-file/
      fileOpenIntent.ts
      fileOpenCoordinator.ts
      openFileWorkflow.ts
    save/
      dirtyActionWorkflow.ts
      promptWorkflow.ts
      remoteChange*.ts
      save*Workflow.ts
    shared/
      format.ts
    status/
      StatusBar.svelte
      statusBarModel.ts
    terminal/
      TerminalPanel.svelte
      TerminalView.svelte
      terminalWorkspaceModel.ts
      terminalWorkspaceController.ts
      terminalSessionModel.ts
      terminalSessionController.ts
      terminalOutputModel.ts
      terminalInputQueue.ts
    tree/
      FileTree.svelte
      ContextMenu.svelte
      fileTreeModel.ts
      treeContextMenuModel.ts
      fileTreeTypes.ts
```

Frontend tests are colocated next to the module they cover. `src/App.svelte`
keeps browser/Tauri side effects and wires domain models together; pure state
and workflow rules should live in the relevant domain folder under `src/lib/`.

## Terminal Architecture

The terminal panel is modeled as a small workspace rather than a single global
terminal. `terminalWorkspaceModel.ts` owns session ordering, active selection,
and panel visibility. Each workspace session contains a single
`terminalSessionModel.ts` state machine for start/stop/output lifecycle.

`TerminalPanel.svelte` renders the VS Code-like shell: header actions, hidden
panel state, and the right-side session list when more than one terminal exists.
`TerminalView.svelte` owns one xterm instance and stays mounted while inactive
so scrollback and emulator state are preserved across terminal switching.

The Rust backend already treats terminals as per-terminal resources. Every
terminal is started with a backend `terminal_id`, has its own PTY writer, output
ring buffer, and output channel. Frontend sessions keep local ids such as
`terminal-1` until the backend id is known, then route output and exit events by
backend id.

Terminal output uses push delivery through Tauri channels as the main path.
`drain_terminal_output` remains a recovery path for startup races, missed
chunks, and reconnect-style catch-up. Fixed frontend polling should not be the
default output strategy.

## Core Types

The UI should not depend directly on `openssh` or SFTP library types. Rust core
should expose stable app-level types.

```rust
pub struct ConnectionId(String);

pub struct RemotePath {
    pub raw: String,
}

pub enum RemoteFileKind {
    File,
    Directory,
    Symlink,
    Other,
}

pub struct RemoteMetadata {
    pub kind: RemoteFileKind,
    pub size: u64,
    pub mtime_ms: Option<i64>,
    pub permissions: Option<u32>,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
}

pub struct RemoteEntry {
    pub path: RemotePath,
    pub name: String,
    pub metadata: RemoteMetadata,
}

pub struct OpenFileResult {
    pub path: RemotePath,
    pub text: String,
    pub metadata: RemoteMetadata,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    pub readonly: bool,
    pub warnings: Vec<FileWarning>,
}

pub struct SaveRequest {
    pub path: RemotePath,
    pub text: String,
    pub expected_metadata: RemoteMetadata,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    pub conflict_policy: ConflictPolicy,
}
```

## RemoteFs Trait

All remote file operations should go through a trait-like abstraction.

```rust
#[async_trait::async_trait]
pub trait RemoteFs {
    async fn list_dir(&self, path: &RemotePath) -> Result<Vec<RemoteEntry>>;
    async fn stat(&self, path: &RemotePath) -> Result<RemoteMetadata>;
    async fn read_prefix(&self, path: &RemotePath, max_bytes: u64) -> Result<Vec<u8>>;
    async fn read_file_limited(&self, path: &RemotePath, max_bytes: u64) -> Result<Vec<u8>>;
    async fn save_file_atomic(&self, request: SaveRequest) -> Result<SaveResult>;
    async fn rename(&self, from: &RemotePath, to: &RemotePath) -> Result<()>;
    async fn create_dir(&self, path: &RemotePath) -> Result<()>;
    async fn remove_file(&self, path: &RemotePath) -> Result<()>;
}
```

The first implementation should be `OpenSshRemoteFs`.

## Command Boundary

Tauri commands should be coarse enough to preserve invariants:

- `connect`
- `disconnect`
- `list_dir`
- `open_file`
- `save_file`
- `create_file`
- `create_dir`
- `rename_entry`
- `delete_entry`
- `refresh_metadata`

Avoid exposing low-level SFTP operations directly to the frontend.

## State Model

Rust core stores connection/session state. Frontend stores view state.

Rust:

- connection registry
- active SSH sessions
- SFTP clients
- recent connection metadata
- log sink

Frontend:

- expanded directories
- selected rows
- open tabs
- dirty documents
- editor cursor/scroll state

The open document payload lives in frontend memory after open, but every save
roundtrip includes the backend metadata from the last known successful state.

## No Mandatory Remote Agent

The MVP should not upload or start a remote daemon.

A future optional `vcode-agent` may help with:

- batch stat
- fast hash
- file watching
- search

But the default path must remain SSH/SFTP only.
