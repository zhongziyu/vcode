<div align="center">

<h1>vcode</h1>

<h3>A lightweight SSH workbench for remote development.</h3>

<p>
  Edit code. Navigate servers. Inspect data. Follow logs. Run terminals and Codex.<br>
  One focused desktop app, with no mandatory vcode daemon, extension host, or project indexer on the remote machine.
</p>

<p>
  <a href="#project-status"><img alt="Status: Alpha" src="https://img.shields.io/badge/status-alpha-e5a50a?style=flat-square"></a>
  <a href="https://v2.tauri.app/"><img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square&amp;logo=tauri&amp;logoColor=white"></a>
  <a href="https://www.rust-lang.org/"><img alt="Rust" src="https://img.shields.io/badge/backend-Rust-000000?style=flat-square&amp;logo=rust&amp;logoColor=white"></a>
  <a href="https://svelte.dev/"><img alt="Svelte 5" src="https://img.shields.io/badge/frontend-Svelte_5-ff3e00?style=flat-square&amp;logo=svelte&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square"></a>
</p>

<p><strong>Cross-platform by design. SSH-native. A practical Swiss Army knife for remote work.</strong></p>

</div>

---

## Why vcode

Remote development should not require turning every server into an IDE host.
On constrained, shared, or latency-sensitive machines, a remote extension host
can spend more time downloading extensions, indexing repositories, starting
language services, and resolving environments than helping you edit one file.

vcode takes a narrower, faster path:

- **Your machine owns the interface.** Tauri, Svelte, Monaco, and xterm run
  locally.
- **SSH remains the contract.** Hosts come from your existing
  `~/.ssh/config`; remote files move through SFTP.
- **Work is lazy by default.** Directories expand on demand, large files are
  paged, and language contributions load only when a file needs them.
- **The server stays quiet.** Connecting does not start indexing, Git scans,
  language servers, package discovery, or Python environment probing.
- **Risky operations have boundaries.** Saves, deletes, downloads, binary
  detection, remote changes, and structured previews are validated below the UI.

This is not a browser wrapped around `ssh`. It is a focused remote workbench
that treats reliable file editing as infrastructure, then builds terminals,
data inspection, and remote agents on top of it.

## At a Glance

| Workspace | What vcode provides |
| --- | --- |
| **Remote files** | Lazy SFTP tree, expandable folders, keyboard navigation, context actions, recursive download and delete |
| **Code editing** | Monaco tabs, minimap, find/replace, syntax highlighting, conflict-aware atomic saves |
| **Large files** | Fast readonly pages, direct jumps, nearby-page cache, live stream/follow mode |
| **Data** | Images, CSV/TSV, Excel, NumPy arrays, and safe PyTorch checkpoint dictionaries |
| **Terminal** | Multiple resizable SSH terminals with session titles and lifecycle management |
| **Codex** | Remote `codex app-server`, history/resume, approvals, model controls, Markdown, diffs, and file links |
| **Host lifecycle** | One canonical connection, cancellable connect, complete resource teardown before host switching |

## Product Principles

### Fast on the path that matters

Opening a server should lead to its files, not to a background initialization
phase. Directory rows are virtualized, file opens are request-scoped, large
content stays out of Monaco unless explicitly requested, and unrelated panes
remain usable while a local operation is busy.

### Safe below the interface

The frontend never gets the final word on destructive or correctness-sensitive
operations. Rust revalidates paths, file snapshots, archive structure, tensor
layouts, and save metadata at the command boundary.

### Optional power, zero baseline tax

Terminal and Codex sessions are started only when requested. Data viewers read
bounded ranges. Future capabilities must remain optional and must not enlarge
the normal connect, browse, and edit path.

## Features

### Remote workspace

- Resolves concrete host aliases from `~/.ssh/config` and applies `HostName`,
  `User`, `Port`, and `IdentityFile` through `ssh -G`.
- Uses the native Russh client for SFTP, SSH keys, local agent identities, and
  `known_hosts` handling.
- Browses directories lazily with fixed-height virtual rows, expandable tree
  nodes, direct folder entry, and keyboard navigation.
- Supports create, rename, safe recursive delete, download, Open with Viewer,
  and Open in Integrated Terminal from context menus.
- Keeps the file tree, Codex panel, editor, and Terminal independently
  resizable.
- Disconnects the active host and every resource it owns before connecting to
  another server.

`ProxyJump` and `ProxyCommand` are not currently supported by the native SFTP
connection path.

### Editing that protects the file

- Multiple Monaco tabs with minimap, find/replace, and lazy language
  contributions for common source and configuration formats.
- Binary and unsupported-encoding detection before text enters the editor.
- UTF-8 BOM and detected line-ending preservation.
- Remote-change detection against the metadata captured when the file opened.
- Same-directory temporary writes followed by rename, rather than writing
  directly into the target file.
- Explicit reload/overwrite decisions for save conflicts.
- Dirty-buffer protection across tab close, rename, delete, disconnect, host
  switching, and application close.

### Large files and live logs

- Prompts at 5 MiB and defaults confirmed files to the readonly Viewer.
- Opens with a 32 KiB first read, then fills a 128 KiB page incrementally.
- Supports page jumps and caches up to three neighboring pages in each
  direction.
- Provides Stream mode with pause, resume, follow, truncation handling, bounded
  polling reads, and a bounded frontend buffer.
- Keeps Viewer paging busy state local to the Viewer instead of blocking the
  file tree or the rest of the application.

### Structured previews

All previews are readonly and snapshot-bound. Formats are recognized from
content where ambiguity would be unsafe; an extension alone is not treated as
proof.

| Format | Preview behavior | Important bounds |
| --- | --- | --- |
| PNG, JPEG, GIF, WebP | Fit, actual size, zoom, reload | Validated magic bytes; 64 MiB source limit |
| CSV, TSV | Virtual table with quoted and multiline records | 256 KiB ranges; 128 columns; 20,000 rows |
| `.xls`, `.xlsx` | Worksheet selector and virtual table | Readonly; 64 MiB source; 512 rows/request; no formula or macro execution |
| `.npy` | High-dimensional Data and Plot views with selectable axes | `npyz` header parser; 1 MiB/page; no object/pickle or structured dtype |
| `.pt`, `.pth`, `.bin` | Expandable checkpoint dictionary plus Tensor Data and Plot views | Non-executing pickle VM; 1 MiB/page; no Python process |

The PyTorch viewer is deliberately different from `torch.load`: it recognizes
ZIP checkpoints, interprets a bounded subset of pickle as data, and keeps
`GLOBAL`, `REDUCE`, and `NEWOBJ` symbolic. Callables are never invoked. Tensor
dtype, shape, stride, storage key, size, and offset are derived by Rust from the
backend-owned parse tree; the frontend cannot choose an arbitrary storage
range. Prepared checkpoint snapshots and storage offsets are cached by
connection, path, size, and mtime for responsive Tensor navigation.

Legacy pickle checkpoints, compressed Tensor storage, `.xlsb`, `.ods`, object
arrays, and unrecognized `.bin` content are reported as unsupported rather than
passed to an unsafe fallback.

### Integrated Terminal

- Multiple xterm sessions over SSH.
- Create, switch, resize, hide/show, and Kill Terminal workflows.
- Starts in the current workspace path or in a folder selected through Open in
  Integrated Terminal.
- Tracks remote process titles such as `zsh` and `tmux` when the shell provides
  them.
- Uses push output with a bounded recovery buffer; fixed polling is not the
  primary transport.

### Remote Codex

When a compatible Codex CLI is already available on the selected server, vcode
can run its `app-server` protocol through the user's existing SSH setup.

- Discovers PATH and compatible VS Code extension-bundled Codex binaries.
- Reuses the remote Codex home, credentials, configuration, and conversation
  history.
- Starts new conversations and resumes existing remote threads.
- Exposes model, reasoning effort, approval policy, sandbox, and network
  controls.
- Renders Markdown, code blocks, links, tables, file references, approval
  prompts, edited-file summaries, and final diffs.
- Opens remote file links directly in vcode.
- Keeps Agent sessions owned by the active connection and stops them during
  disconnect.

Codex is optional. Normal file browsing never probes or starts it.

### Downloads and destructive tasks

- Downloads into `~/Downloads/vcode/<host>/` without overwriting an existing
  local path.
- Shows cancellable progress and recent results in a Downloads panel.
- Skips symlinks during recursive directory downloads and refuses a symlink as
  the download root.
- Previews a directory delete, requires explicit confirmation, reports
  progress, and supports cancellation.
- Performs recursive deletion through SFTP without invoking `rm -rf`.
- Deletes symlinks as links and never follows them into their targets.

## Architecture

vcode is a local Tauri 2 application. The UI owns interaction; Rust owns remote
I/O and correctness-sensitive boundaries.

```text
Local desktop

  Svelte 5 + Monaco + xterm
              |
              | Tauri commands, channels, lifecycle events
              v
  Rust state + feature command boundaries
              |
              +-- Russh + SFTP ---------- remote files
              +-- ssh + PTY ------------- remote shell
              +-- ssh + JSON-RPC -------- remote Codex app-server

Remote server

  No mandatory vcode daemon or extension host
```

Feature controllers own canonical state and cancellation on the frontend.
Connection-scoped resources are registered and torn down together on the Rust
side. See [Architecture](docs/architecture.md) for module ownership, runtime
flows, cache boundaries, and security invariants.

## Quick Start

vcode is currently run from source. The client is designed for Windows, macOS,
and Linux; Linux is currently the primary development and verification platform.

### Requirements

- Node.js and npm
- Rust and Cargo
- Tauri 2 system prerequisites for the local platform
- A local OpenSSH client and usable `~/.ssh/config`
- A target SSH server with SFTP enabled
- Optional: a remote Codex CLI with `app-server` support

### Run the desktop app

```sh
git clone https://github.com/zhongziyu/vcode.git
cd vcode
npm ci
npm run tauri -- dev
```

vcode reads host aliases from your existing SSH configuration. It does not ask
you to copy private keys into the project.

## Project Status

vcode is usable alpha software under active development. Its strongest path is
already the one it was created for: connect to a remote server, navigate files,
edit safely, inspect structured data, and keep a shell close at hand.

The following are deliberate current boundaries, not hidden background work:

- No notebook runtime or Python execution command
- No LSP or debugger
- No plugin marketplace or extension host
- No Git source-control UI
- No workspace-wide search or remote file watcher
- No automatic remote package or tool installation

Reliable file editing remains the baseline. New capabilities must preserve its
startup cost, responsiveness, and safety model.

## Development

Run the main verification commands:

```sh
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
npm run tauri -- build
```

See [Development](docs/development.md) for native prerequisites, proxy behavior,
and contribution checks.

## Documentation

The repository intentionally keeps permanent documentation small:

- `README.md` is the product and usage entry point.
- [docs/architecture.md](docs/architecture.md) records current ownership,
  runtime flows, and invariants.
- [docs/development.md](docs/development.md) covers build, test, and maintenance
  workflows.

Temporary implementation plans belong in issues or commits. Code and colocated
tests remain the source of truth for detailed state transitions and protocol
payloads.

## License

vcode is available under the [MIT License](LICENSE).
