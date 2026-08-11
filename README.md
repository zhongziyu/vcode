# vcode

vcode is a lightweight, SSH-first desktop workbench for editing files on remote
Linux servers. It resolves hosts from the local OpenSSH configuration and keeps the normal
file workflow local, without installing a VS Code server, extension host, or
project indexer on the remote machine.

The project is usable but still under active development. Linux is the primary
platform.

## Current Features

### Remote workspace

- Lists concrete host aliases from `~/.ssh/config`; HostName, User, Port, and
  IdentityFile are resolved through `ssh -G`. SSH keys, the local SSH agent,
  and known_hosts are handled by the native Russh client. ProxyJump and
  ProxyCommand are not yet supported.
- Connects through SFTP and browses directories lazily.
- Supports expandable tree rows, keyboard navigation, direct folder entry, and
  a resizable file-tree pane.
- Provides context-menu actions for create, rename, recursive delete, download,
  Open with Viewer, and Open in Integrated Terminal.
- Switches hosts by disconnecting the current connection and all resources it
  owns before starting the new connection.

### Editing

- Uses Monaco with multiple tabs, minimap support, find/replace, and lazy syntax
  contributions for common source and configuration formats.
- Detects likely binary files and rejects unsupported text encodings instead of
  silently corrupting them.
- Preserves UTF-8 BOM and detected line endings.
- Detects remote changes using the metadata captured when a file was opened.
- Saves through a same-directory temporary file and rename, with explicit
  reload/overwrite handling on conflicts.
- Prompts before losing dirty buffers during close, rename, delete, disconnect,
  or host switching.

### Document previews

- Opens PNG, JPEG, GIF, and WebP files in a readonly image Preview tab with
  fit-to-pane, actual-size, zoom, and reload controls.
- Reads a fixed remote SFTP snapshot, validates the image magic bytes, and
  limits image previews to 64 MiB. Preview bytes are not retained in the
  reactive frontend state.
- Opens CSV and TSV files in a readonly virtual table Preview. It reads
  256 KiB remote byte ranges on demand, supports quoted fields and multiline
  records, and caps the table at 128 columns and 20,000 rows per preview.
- Opens `.xls` and `.xlsx` workbooks in the same virtual table Preview with a worksheet
  selector. Workbook parsing is readonly, does not execute formulas or macros,
  and is bounded to a 64 MiB source, 512 worksheet rows per request, and
  safety-checked worksheet dimensions. `.xlsb` and `.ods` are not enabled.
- Opens `.npy` arrays in a readonly virtual Array Preview. For high-dimensional
  arrays, two dimensions can be selected for Data and Plot views while the
  remaining dimensions are fixed by indices. The backend parses the NumPy
  header with `npyz` and reads at most 1 MiB of array data per page; it never
  downloads the complete array solely to render a page. Object/pickle and
  structured dtypes are rejected, retained rows are capped at 20,000, and
  both C-order and Fortran-order numeric arrays are supported.
- Opens `.pt`, `.pth`, and `.bin` candidates in a readonly PyTorch checkpoint
  dictionary viewer. ZIP-based checkpoints are recognized from their contents,
  and a bounded, non-executing pickle VM renders nested dictionaries, lists,
  tuples, scalars, configuration objects, and tensor metadata as an expandable
  tree. Selecting a tensor loads bounded Data and Plot pages directly from its
  uncompressed ZIP storage, with selectable axes for high-dimensional values.
  Pickle callables are represented symbolically and never invoked; vcode never
  starts Python or downloads a complete checkpoint solely for preview. Legacy
  pickle files, compressed tensor storage, and unrecognized `.bin` content remain
  protected from execution and are reported as unsupported.

### Large files and logs

- Prompts at 5 MiB and defaults confirmed files to a readonly Viewer.
- Uses 128 KiB pages, a 32 KiB first read, direct page jumps, and nearby-page
  prefetching for fast initial display.
- Provides an SFTP-polled stream mode with pause, resume, follow, truncation
  handling, bounded reads, and a bounded frontend buffer.

### Terminal and Codex

- Provides multiple integrated xterm terminals over SSH, including resize,
  process titles, session switching, and Ctrl/Cmd+Backquote panel toggling.
- Runs the remote Codex CLI through `codex app-server` when available on the
  selected server.
- Reuses remote Codex history, supports resume, model/reasoning/approval
  controls, approval prompts, Markdown rendering, file links, and file-change
  summaries.
- Keeps Codex credentials and configuration on the remote host.

### Downloads and destructive tasks

- Downloads files or directories to `~/Downloads/vcode/<host>/` without
  overwriting existing local paths.
- Shows cancellable progress and recent results in a Downloads panel.
- Skips symlinks while recursively downloading directories and refuses a
  symlink as the download root.
- Deletes directories recursively through SFTP with a confirmation boundary,
  progress, cancellation, and no symlink traversal.

## Deliberate Boundaries

vcode does not currently provide notebooks, Python execution commands, LSP,
debugging, a plugin marketplace, Git source-control UI, workspace-wide search,
or automatic remote tool installation. No language server or project scan is
started on connect.

These boundaries are intentional: reliable file editing remains the baseline,
and optional features must not slow it down.

## Requirements

- Node.js and npm
- Rust and Cargo
- Tauri 2 system prerequisites for the local platform
- Local OpenSSH client and a usable `~/.ssh/config`
- An SSH server with SFTP enabled
- Optional: a remote Codex CLI with `app-server` support

## Development

Install dependencies and start the desktop app:

```sh
npm ci
npm run tauri -- dev
```

Run the main verification commands:

```sh
npm test
npm run build
npm run tauri -- build
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

See [Development](docs/development.md) for native prerequisites, proxy behavior,
and contribution checks. See [Architecture](docs/architecture.md) for current
module ownership, runtime flows, and safety invariants.

## Documentation Policy

The repository intentionally keeps documentation small:

- `README.md` is the product and usage entry point.
- `docs/architecture.md` describes the current implementation and invariants.
- `docs/development.md` describes how to build, test, and maintain it.

Temporary implementation plans belong in issues or commits, not permanent
documents. Code and colocated tests are the source of truth for detailed state
transitions and protocol payloads.

## License

MIT. See [LICENSE](LICENSE).
