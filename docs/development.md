# Development

## Prerequisites

Install:

- Node.js and npm
- Rust and Cargo
- a local OpenSSH client
- the native dependencies required by Tauri 2 for your platform

On Windows, install the following in addition to Node.js and Rust:

- Visual Studio 2022 Build Tools with the **Desktop development with C++** workload
  (including the Windows 10/11 SDK and MSVC toolset)
- Microsoft Edge WebView2 Runtime (normally already present on Windows 10/11)
- The optional OpenSSH Client feature, or another `ssh.exe` available on `PATH`

Install Rust with the MSVC toolchain. Verify it with:

```powershell
rustup default stable-x86_64-pc-windows-msvc
rustc -vV
```

Use the current Tauri documentation for distributions not listed here:
https://v2.tauri.app/start/prerequisites/

On Fedora, the relevant packages are:

```sh
sudo dnf check-update
sudo dnf install webkit2gtk4.1-devel \
  openssl-devel \
  curl \
  wget \
  file \
  libappindicator-gtk3-devel \
  librsvg2-devel \
  libxdo-devel
sudo dnf group install "c-development"
```

Missing `gio-2.0.pc`, `glib-2.0.pc`, `gdk-3.0.pc`, `cairo.pc`, or
`javascriptcoregtk-4.1.pc` during Cargo compilation indicates missing native
packages or an incorrect `PKG_CONFIG_PATH`.

## Local Setup

Install the locked frontend dependencies:

```sh
npm ci
```

PowerShell uses the same commands. The npm scripts clear proxy variables through
`scripts/clean-env.mjs`, so `npm run dev` and `npm run tauri -- dev` work on both
Windows and Linux. If PowerShell reports that `npm.ps1` is blocked by the
execution policy, use `npm.cmd` instead, for example `npm.cmd ci` and
`npm.cmd run tauri -- dev`.

The host picker reads concrete aliases from `~/.ssh/config`. Verify the target
works with the system client before debugging vcode:

```sh
ssh <host-alias>
```

The remote server must expose SFTP. Codex integration additionally requires a
remote Codex CLI with `app-server` support, either on the login shell path or in
a compatible remote VS Code extension installation.

The native SSH backend currently resolves HostName, User, Port, and IdentityFile
with `ssh -G`, then connects with Russh. It supports unencrypted private keys and
the local SSH agent. ProxyJump, ProxyCommand, and interactive private-key
passphrase prompts are not yet supported.

## Running

Run the complete Tauri app:

```sh
npm run tauri -- dev
```

Run only the frontend in a browser when working on UI that does not require
Tauri commands:

```sh
npm run dev
```

The browser-only surface cannot exercise SSH, local downloads, Terminal PTYs,
Codex processes, or native window behavior.

## Proxy Behavior

The `dev` and `tauri` npm scripts remove proxy environment variables only for
their child processes and set localhost exclusions. They do not change shell,
Firefox, desktop, or system proxy settings.

On Linux, vcode also configures its WebKitGTK data manager with no proxy before
creating the app window. This prevents an offline desktop proxy such as
`127.0.0.1:9098` from intercepting the local Vite URL. `GIO_USE_PROXY_RESOLVER`
and `GSETTINGS_BACKEND` in the npm scripts handle the equivalent GIO behavior
during development.

## Verification

Run all frontend model and workflow tests:

```sh
npm test
```

Build the production frontend and verify TypeScript/Svelte compilation:

```sh
npm run build
```

Run Rust tests and a normal backend check:

```sh
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

Check Rust formatting and patch whitespace before committing:

```sh
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
git diff --check
```

The production build currently reports a large-chunk warning for Monaco and its
TypeScript worker. Treat a size increase as a performance signal, but the known
warning alone is not a build failure.

## Test Strategy

Pure state transitions belong in TypeScript models with colocated Vitest files.
Rust tests cover path validation, serialization-independent behavior, task
state, process command construction, metadata comparison, and bounded I/O
calculations.

Changes to real remote workflows still need focused manual validation because
unit tests do not create an SSH/SFTP server. Match the test scope to the change:

- Connection changes: connect, stop while connecting, disconnect, and switch
  between two hosts with Codex and Terminal sessions open.
- Editing changes: open, modify, save, conflict, retry, close dirty tabs, and
  remote rename/delete interactions.
- Large-file changes: first paint, page jumps, nearby cache, stream growth,
  pause/resume/follow, and truncation.
- Terminal changes: start, type, resize, switch sessions, copy, kill, hide/show,
  and disconnect.
- Codex changes: discovery, history/read/resume, prompt streaming, approvals,
  Markdown/file links, changes, and disconnect cleanup.
- Delete/download changes: symlinks, cancellation, permissions, name conflicts,
  partial failures, and connection loss.

## Code Organization

- Keep `src/App.svelte` as the integration boundary, not the home of new state
  machines.
- Put pure frontend rules under the matching `src/lib/<domain>/` directory and
  test them without Tauri or browser state.
- Keep correctness-sensitive remote behavior in Rust. Frontend validation is
  for feedback, not trust.
- Add a new abstraction only when it removes real duplication or establishes a
  necessary ownership boundary.
- Use Tauri Channels for sustained output. Keep polling only for bounded remote
  state checks or recovery.
- Capture connection, path, session, and request generation before asynchronous
  work; reject late results after any of them changes.
- Preserve unrelated user changes in a dirty worktree.

See [Architecture](architecture.md) before changing connection ownership,
save/delete/download safety, Terminal transport, or Codex protocol state.

## Documentation Policy

Documentation is intentionally limited to the repository README, this guide,
and the architecture document.

Update an existing document when behavior changes. Add a new permanent document
only for a stable cross-cutting contract that cannot fit either existing guide.
Do not commit temporary roadmaps, implementation slices, stale "planned module"
trees, or duplicate feature inventories. Use issues and commits for plans; use
code and tests for detailed state-machine behavior.
