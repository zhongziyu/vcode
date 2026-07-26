# Technology Stack

## MVP Stack

Recommended stack:

```text
Desktop: Tauri 2
Backend: Rust
Frontend: Svelte 5 or React + TypeScript
Editor: Monaco Editor
SSH: system OpenSSH through openssh crate
SFTP: openssh-sftp-client
Virtual list: TanStack Virtual or equivalent
Binary detection: content_inspector
Encoding: encoding_rs, chardetng
Diff: similar
Logging: tracing
Errors: thiserror
```

## Rust Crates

Candidate crates:

```toml
tauri = "2"
tokio = { version = "1", features = ["full"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
thiserror = "2"
anyhow = "1"
openssh = "0.11"
openssh-sftp-client = "0.15"
uuid = { version = "1", features = ["v4", "serde"] }
content_inspector = "0.2"
encoding_rs = "0.8"
chardetng = "0.1"
similar = "2"
dirs = "6"
time = "0.3"
tracing = "0.1"
tracing-subscriber = "0.3"
```

Exact versions should be checked at implementation time.

## Frontend Packages

Core packages:

```json
{
  "monaco-editor": "latest"
}
```

React option:

```json
{
  "@tanstack/react-virtual": "latest",
  "lucide-react": "latest"
}
```

Svelte option:

```json
{
  "@tanstack/svelte-virtual": "latest",
  "lucide-svelte": "latest"
}
```

## Why OpenSSH First

The MVP should reuse the user's real SSH environment:

- `~/.ssh/config`
- host aliases
- ssh-agent
- private key handling
- jump hosts
- proxy commands
- known hosts
- ControlMaster where configured

Reimplementing all of that through a native Rust SSH library is not a good MVP
tradeoff.

## Why Monaco

Monaco Editor is now the primary editor surface for vcode:

- familiar VS Code-like editing behavior
- built-in find and replace
- mature context menu and editor actions
- JSON, CSS, HTML, JavaScript, and TypeScript worker support
- strong fit for future Go to Definition and language-service workflows
- better default editor affordances for users coming from VS Code

The tradeoff is a larger frontend bundle and more worker setup. This is
acceptable as long as remote startup stays lightweight and normal SSH/SFTP file
editing remains reliable.

Monaco language contributions are loaded on demand. The editor can first show a
new document as plaintext, then upgrade syntax highlighting after the matching
language module arrives. Worker scripts are also created lazily from
`MonacoEnvironment.getWorker`; the TypeScript worker is reserved for JavaScript
and TypeScript labels so Python, YAML, shell, Markdown, Rust, text, and log files
do not trigger it.

Large file viewing should still stay outside Monaco. The large-file viewer uses
windowed reads and stream buffers so logs do not have to be loaded into the main
editor model.

See [Language Agent Strategy](language-agent-strategy.md) for the remote agent
and editor decision record.

## Terminal Stack

The app now includes an optional multi-terminal panel built on xterm.js,
`@xterm/addon-fit`, and Rust `portable-pty`. Backend terminal output is pushed
to the frontend through Tauri v2 channels, with a bounded Rust ring buffer kept
as a recovery path for missed chunks. Terminal start/stop/write/resize commands
are scoped by backend terminal id, which lets the frontend manage multiple
independent terminal sessions without a remote agent.

## Future Optional Pieces

Not in MVP:

- `russh` native SSH backend
- optional `vcode-agent`
- Jupyter server integration
- LSP support

If `vcode-agent` is added, it should start as a tiny optional process for
document sync and Go to Definition only. It should not inherit Lapce's plugin,
debugger, terminal, Git, watcher, or WASI runtime architecture by default.
