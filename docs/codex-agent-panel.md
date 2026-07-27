# Codex Agent Panel

## Goal

Add an optional remote Codex panel to vcode. The panel should feel closer to a
small IDE assistant than a terminal wrapper: explicit working directory,
structured transcript, visible status, stop/kill controls, and clear file
change review.

The MVP targets remote Codex first. The remote server already owns the Codex CLI
installation, auth, config, and history. vcode should start Codex under the same
SSH user and working directory instead of copying credentials or emulating the
VS Code extension host.

## Non-Goals

- Do not load VS Code or Obsidian plugins.
- Do not reverse engineer private extension internals.
- Do not parse the Codex TUI as the primary protocol.
- Do not install or update `codex` automatically.
- Do not read, copy, display, or edit remote Codex credentials.
- Do not silently overwrite dirty editor buffers when an agent changes files.

## References

- OpenAI Codex CLI documentation: https://developers.openai.com/codex/cli
- Codex IDE documentation: https://learn.chatgpt.com/docs/codex/ide
- Codex app-server README: https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md
- Claudian, useful for provider-neutral agent UI ideas: https://github.com/YishenTu/claudian
- Codex AI Agent for Obsidian, useful for Codex-first lightweight UX ideas: https://github.com/j4charlie/codex-ai-agent
- Codex for Obsidian, useful as a smaller Codex-first plugin reference: https://github.com/lufie/codex-for-obsidian

These projects are references for product shape and state organization, not
runtime dependencies for vcode.

## Architecture

```text
Tauri/Svelte UI
  |
  | Tauri commands + Channel events
  v
Rust agent manager
  |
  | local ssh process
  v
Remote server
  |
  | codex app-server --stdio
  v
Remote Codex app-server
```

The remote app-server path is preferred because it is designed for rich
interfaces. vcode should use a structured stdio JSON-RPC transport instead of
driving the terminal UI.

## Session Lifecycle

1. User connects to an SSH host through the normal vcode connection flow.
2. User runs Codex discovery for that connection.
3. If Codex and `codex app-server` are available, the UI enables agent actions.
4. User starts a Codex session from an explicit directory:
   - current root
   - selected folder
   - current file's parent
5. Rust starts `ssh <host> "cd <cwd> && exec codex app-server --stdio"`.
6. Frontend sends structured requests and receives streamed events through a
   Tauri channel.
7. Stop/Kill is always available.
8. On turn completion, vcode checks changed files and offers review actions.

## Remote History

Remote Codex history should be reused through the app-server protocol instead
of by reading remote storage files directly.

Implemented path:

- `thread/list`: fetches recent remote Codex threads from the SSH user's Codex
  installation and shows them in the Codex panel.
- `thread/turns/list`: opens one historical thread in a read-only detail view by
  fetching one recent page of turn summaries.
- `thread/read`: protocol parsing is kept available for a later fallback path,
  but full `includeTurns` reads are not the default because large histories can
  be expensive.

Current boundary:

- New vcode chats are persistent app-server threads, so completed chats can
  flow back into the remote Codex history list.
- History viewing does not replace or resume the active live thread.
- A history list/read failure is contained inside the history UI state and does
  not mark the active chat as failed.
- `thread/resume` is intentionally deferred until the read-only history schema
  is verified on real remote data.
- Pagination UI is intentionally minimal: the current implementation fetches
  the latest page first and stores cursors for the next slice.

## Security Boundaries

- Always show host and cwd in the agent panel.
- Require an explicit user action before starting an agent session.
- Keep Codex credentials on the remote host.
- Never read remote `~/.codex` auth files.
- Never auto-edit remote Codex config.
- Start remote app-server with workspace-write network access enabled through
  Codex's `sandbox_workspace_write.network_access=true` config override.
- Start normal vcode threads with `sandbox: "workspace-write"` and persistent
  history. The approval profile selector currently maps to:
  - Ask for approval: `approvalPolicy: "untrusted"`, reviewer `user`
  - Approve for me: `approvalPolicy: "on-request"`, reviewer `auto_review`
  - Full access: `approvalPolicy: "never"`, sandbox `danger-full-access`
- The composer settings menu controls approval profile, model, and reasoning
  effort for new threads and sends model/reasoning/approval overrides with new
  turns.
- Treat agent file writes as external remote changes.
- Reuse existing save-conflict and dirty-buffer checks before saving.
- Show git status/diff after an agent turn when the cwd is inside a git repo.
- Symlinks and remote paths must keep the same safety posture as file-tree
  operations: operate on the requested path, and avoid surprising recursion.

## Frontend Shape

Recommended first files:

```text
src/lib/agent/
  AgentPanel.svelte
  AgentTranscript.svelte
  AgentComposer.svelte
  agentSessionModel.ts
  agentWorkspaceModel.ts
  agentProviderTypes.ts
```

The first UI should include:

- provider label: Codex
- host and cwd
- status: unavailable, ready, starting, running, waiting, failed, stopped
- New Chat
- Stop
- transcript
- prompt composer
- Attach Current File
- Attach Selection
- Attach Current Directory

Current UI notes:

- The main Codex panel opens on remote history first.
- The history list shows three recent chats by default; `View all` opens a
  scrollable dropdown for the loaded page.
- New local chats use the same two-level navigation model as history: a new
  live conversation opens in the detail view, and `<` returns to the chat list
  where that live conversation appears as a local row until it is represented by
  remote history.
- Protocol logs, raw app-server output, host/cwd, and token/debug fields live in
  a hidden Diagnostics window opened from the toolbar.

The file tree can later add:

- `Open Codex Here` on folders
- `Ask Codex About This File` on files

## Backend Shape

Recommended first Rust files:

```text
src-tauri/src/agent/
  mod.rs
  discovery.rs
  types.rs
  process.rs
  manager.rs
  jsonrpc.rs
```

The first implemented backend command should be discovery:

```text
detect_remote_codex(connectionId) -> {
  found,
  path,
  version,
  appServerSupported,
  error
}
```

Discovery should run short, non-interactive SSH commands:

```sh
command -v codex
codex --version
codex app-server --help
```

Discovery must not start a persistent process.

## MVP Slices

### Slice 1: Discovery

- Add `detect_remote_codex`.
- Surface a clear result in the frontend API.
- Keep UI changes minimal.

### Slice 2: Agent Panel Shell

- Add a right-side Codex panel.
- Show host/cwd/discovery status.
- Add `Open Codex Here` entry point from a folder.
- Start with no app-server process, or a mocked transcript.

### Slice 3: App-Server Process

- Start and stop `codex app-server --stdio` over SSH.
- Push events through Tauri Channel.
- Keep a small backend session registry for cleanup on disconnect.

### Slice 4: Prompt Loop

- Initialize the app-server protocol.
- Send one user prompt.
- Render streamed response/events.
- Show unknown protocol messages as folded raw diagnostics instead of crashing.

### Slice 5: File Change Review

- After completion, run `git status --short` and `git diff --stat`.
- Let users open changed files or diffs.
- Do not auto-commit.

### Slice 6: Remote History

- List remote Codex history with `thread/list`.
- Read selected historical threads with paginated `thread/turns/list`.
- Keep historical turns read-only until resume semantics and permissions are
  explicit.
- Add pagination once the first page is validated against real app-server
  output.

## Future Claude Path

Claude should be another provider behind the same agent UI model. If Claude Code
exposes a stable app/server protocol, use that. If not, isolate any CLI/PTY
fallback behind a provider adapter so Codex does not inherit terminal-parsing
complexity.
