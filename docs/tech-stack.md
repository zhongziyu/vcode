# Technology Stack

## MVP Stack

Recommended stack:

```text
Desktop: Tauri 2
Backend: Rust
Frontend: Svelte 5 or React + TypeScript
Editor: CodeMirror 6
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
  "@codemirror/state": "latest",
  "@codemirror/view": "latest",
  "@codemirror/commands": "latest",
  "@codemirror/search": "latest",
  "@codemirror/language": "latest",
  "@codemirror/lang-rust": "latest",
  "@codemirror/lang-python": "latest",
  "@codemirror/lang-javascript": "latest",
  "@codemirror/lang-json": "latest"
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

## Why CodeMirror

CodeMirror 6 is preferred over Monaco for MVP:

- smaller default footprint
- modular features
- good enough code editing
- easier to keep lightweight
- future-friendly for cell-based editing

Go to Definition does not require Monaco. CodeMirror can provide cursor
position, commands, decorations, and keybindings while the actual definition
lookup lives behind vcode's backend or optional remote agent.

Monaco remains a possible future option if VS Code-like editing becomes more
important than startup size and simplicity. Treat a Monaco migration as a
product-direction change rather than a small editor swap.

See [Language Agent Strategy](language-agent-strategy.md) for the remote agent
and Monaco decision record.

## Future Optional Pieces

Not in MVP:

- `russh` native SSH backend
- xterm.js terminal panel
- `portable-pty`
- optional `vcode-agent`
- Jupyter server integration
- LSP support

If `vcode-agent` is added, it should start as a tiny optional process for
document sync and Go to Definition only. It should not inherit Lapce's plugin,
debugger, terminal, Git, watcher, or WASI runtime architecture by default.
