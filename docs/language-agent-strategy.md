# Language Agent Strategy

## Decision

vcode should keep its default remote workflow agentless.

An optional remote agent may be introduced for language features, but it should
be a tiny, explicit, stoppable process rather than a trimmed copy of Lapce's full
remote proxy.

The first useful language feature should be Go to Definition. Completion,
diagnostics, rename, formatting, debugger support, terminal integration, Git UI,
plugins, and notebooks are later decisions and must not be required for normal
remote file editing.

## Product Boundary

vcode is still primarily:

```text
SSH/SFTP remote file workbench
  - fast connection
  - lazy directory browsing
  - safe remote open/save
  - large file/log viewing
```

It is not trying to become:

```text
remote IDE platform
  - plugin host
  - language-server marketplace
  - debugger platform
  - terminal suite
  - project indexer
```

Language features are optional power, not the baseline experience.

## Remote Capability Levels

### Level 0: Agentless

This is the default mode and must remain useful by itself.

```text
Local Tauri app
  |
  | OpenSSH / SFTP
  v
Remote server
```

Supported work:

- list directories lazily
- stat files and directories
- read small files
- read large file windows
- stream growing logs by polling
- save files safely
- detect conflicts before saving

No remote binary is uploaded. No language server is started. No project scan is
triggered.

### Level 1: Tiny Agent

This mode is enabled only when the user turns on language features or another
capability that needs a persistent remote process.

```text
Local Tauri app
  |
  | ssh stdio / json-rpc
  v
vcode-agent
  |
  +-- file operations
  +-- document sync
  +-- optional LSP stdio bridge
```

The tiny agent should provide:

- RPC transport over stdio
- stat/read_dir/read_file_window
- atomic save helpers
- open document tracking
- full-text document sync for MVP
- start/stop language server
- Go to Definition request forwarding
- path-to-URI and URI-to-path conversion
- clear error mapping

The tiny agent should not download tools, install packages, start language
servers automatically, or keep running after the user stops it.

### Level 2: Optional Tools

These features may be added later, but each should remain opt-in:

- remote ripgrep search
- references
- hover
- completion
- diagnostics
- formatting
- terminal
- notebook/Python workflow

Each tool must be judged against the core rule: it must not make normal remote
file editing slower or less reliable.

## What To Avoid From Lapce Proxy

Lapce's proxy is designed for a full remote IDE experience. It is valuable as a
reference, but too broad as vcode's remote agent base.

Discard these capabilities for vcode's tiny agent:

- WASI plugin runtime
- Volt plugin install/load/enable/disable workflow
- DAP/debugger support
- integrated terminal and PTY handling
- Git operations and source-control UI support
- global workspace search
- file watcher
- trash integration
- code actions
- rename symbol
- semantic tokens
- inlay hints
- code lens
- call hierarchy
- type definition
- implementation lookup
- workspace symbols
- document formatting
- plugin-driven LSP catalog
- remote proxy download/update system modeled around a full IDE proxy

Avoid these dependencies in the first tiny-agent version:

```toml
alacritty_terminal
git2
wasmtime
wasmtime-wasi
wasi-common
wasi-experimental-http-wasmtime
notify
trash
grep-searcher
grep-matcher
grep-regex
ignore
reqwest
tar
flate2
zstd
```

Some of these may be useful later, but they should not be part of the first
language-agent cut.

## What To Learn From Lapce

Use Lapce as a reference for design details, not as the direct base for the
minimal agent.

Useful ideas:

- stdio RPC shape
- request/notification/response separation
- LSP `Content-Length` framing
- LSP process lifecycle
- stderr logging for language servers
- document open/change/save notifications
- UTF-16 LSP position handling
- remote proxy startup flow

Risky things to copy:

- plugin host architecture
- plugin catalog
- WASI runtime
- DAP integration
- terminal integration
- broad proxy request enum
- workspace-wide background features

## Minimal Agent Shape

Recommended crate layout:

```text
crates/
  vcode-agent/
    Cargo.toml
    src/
      main.rs
      rpc.rs
      transport.rs
      fs.rs
      save.rs
      document.rs
      error.rs
      lsp/
        mod.rs
        client.rs
        framing.rs
        capabilities.rs
        uri.rs
```

Recommended first dependencies:

```toml
anyhow = "1"
thiserror = "2"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
lsp-types = "0.95"
```

Use `tokio` only if async process and IO management clearly simplifies the
implementation. A synchronous stdio agent with threads and channels may be
smaller and easier to reason about for the first version.

## Minimal RPC

The first protocol should be intentionally small.

```rust
#[serde(tag = "method", content = "params")]
enum AgentRequest {
    Stat {
        path: PathBuf,
    },
    ReadDir {
        path: PathBuf,
    },
    ReadFileWindow {
        path: PathBuf,
        offset: u64,
        length: u64,
    },
    WriteFileAtomic {
        path: PathBuf,
        content: String,
        expected: RemoteMetadata,
    },
    StartLanguageServer {
        language_id: String,
        root: PathBuf,
        command: String,
        args: Vec<String>,
    },
    StopLanguageServer {
        language_id: String,
    },
    DidOpen {
        path: PathBuf,
        language_id: String,
        version: i32,
        text: String,
    },
    DidChange {
        path: PathBuf,
        version: i32,
        text: String,
    },
    Definition {
        path: PathBuf,
        line: u32,
        character: u32,
    },
}
```

MVP document sync can use full-text updates. Incremental LSP edits should be
added only after the simpler version works reliably.

## Go To Definition Flow

The first vertical slice should look like this:

```text
User invokes Go to Definition
  |
  v
Frontend checks active file and cursor position
  |
  v
Rust app ensures language features are enabled
  |
  v
Optional vcode-agent starts or reuses a configured LSP process
  |
  v
Agent sends didOpen/didChange if needed
  |
  v
Agent sends textDocument/definition
  |
  v
Frontend opens the target file and jumps to line/column
```

First implementation constraints:

- one language first
- Linux remote first
- user-configured language server command
- no automatic language server install
- no automatic language server startup on connect
- no language features for large viewer sessions
- stop button for language server or agent
- language failure must not affect open/save/viewer behavior

## Monaco Vs CodeMirror

### Current Recommendation

Keep CodeMirror 6 for vcode's MVP and near-term language features.

Monaco is not a bad editor, but it is not the best match for vcode's current
product constraint: small, predictable, SSH-first, and deliberately not a VS
Code clone.

### Why CodeMirror Still Fits

CodeMirror is a better default for vcode because it is:

- modular
- relatively small
- easy to embed in Svelte/Tauri
- good enough for text editing
- compatible with custom save/session logic
- suitable for lightweight syntax highlighting
- easier to keep separate from the large-file viewer
- less likely to pull the product toward full IDE behavior

Go to Definition does not require Monaco. CodeMirror can expose cursor position,
commands, decorations, clickable definition targets, and keybindings. The actual
definition lookup should live behind vcode's backend/agent protocol, not inside
the editor widget.

### Where Monaco Is Stronger

Monaco becomes attractive if vcode intentionally moves toward a VS Code-like
editing experience:

- richer editor defaults
- familiar VS Code keybindings and behavior
- mature minimap, overview ruler, and editor UI affordances
- strong TypeScript/JavaScript editing story
- easier mental model for users expecting VS Code-like interactions
- larger ecosystem around Monaco/LSP integration

However, these strengths come with costs:

- larger frontend bundle
- web worker setup complexity
- more VS Code-shaped assumptions
- more complicated language integration story in Tauri
- higher chance of duplicating VS Code/Lapce instead of staying focused
- less control over keeping the editor minimal

### Decision Rule

Use CodeMirror while vcode's primary job is:

```text
safe remote file editing + large file viewing + optional Go to Definition
```

Consider Monaco only if the primary job changes to:

```text
VS Code-like editor surface + broad language intelligence
```

Switching to Monaco should be treated as a product direction change, not a small
implementation detail.

## Near-Term Plan

1. Keep the current agentless SSH/SFTP workflow stable.
2. Add language-feature documentation and UI concepts before implementation.
3. Define the tiny-agent RPC contract.
4. Prototype Go to Definition for one language with a user-provided LSP command.
5. Measure remote upload size, startup time, definition latency, and shutdown
   reliability.
6. Add more LSP methods only if the first vertical slice stays lightweight.

