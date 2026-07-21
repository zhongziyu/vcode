# vcode

vcode is a lightweight, SSH-first remote file editor.

As an algorithm engineer, I was frequently troubled by VS Code's sluggish performance, bloated extensions, and inaccessible remote servers under poor network conditions. To solve these pain points, I developed this SSH-first remote file editor for VS Code, which covers all essential operations for my daily algorithm development workflow.

The first version is not a VS Code replacement and not a full IDE. Its job is
smaller and sharper:

- connect to a remote server quickly through SSH
- browse remote files lazily through SFTP
- open text files safely
- edit with a fast local editor
- save remote files reliably
- avoid remote extension hosts, project indexing, and large server downloads

Python execution and notebook support are future extensions. The MVP optimizes
for a stable and efficient remote file editing workflow.

## Product Position

vcode should feel closer to a fast remote workbench than a general IDE.

It intentionally avoids these default behaviors:

- no mandatory remote agent
- no automatic recursive project scan
- no automatic language server startup
- no default notebook or Python environment probing
- no extension host
- no background package installation on the remote server

The default remote dependency should be only:

- `ssh`
- SFTP subsystem
- basic POSIX shell commands where needed

## MVP Scope

The MVP focuses on these workflows:

1. Select an SSH host.
2. Connect using the user's existing OpenSSH configuration.
3. Browse remote directories on demand.
4. Open a text file after size, binary, and encoding checks.
5. Edit the file locally.
6. Save with conflict detection and remote atomic replacement.
7. Recover clearly from connection, permission, disk, and conflict errors.

See [docs/mvp.md](docs/mvp.md) for the full MVP plan.

## Architecture

The proposed architecture is:

```text
Tauri desktop app
  |
  | commands/events
  v
Rust core
  |
  | OpenSSH / SFTP
  v
Remote server
```

Frontend:

- Tauri WebView
- Svelte or React
- Monaco Editor
- virtualized file tree

Backend:

- Rust
- system OpenSSH through `openssh`
- SFTP through `openssh-sftp-client`
- explicit remote file editing model

See [docs/architecture.md](docs/architecture.md).

## Documentation

- [Setup](docs/setup.md)
- [Product Notes](docs/product.md)
- [Architecture](docs/architecture.md)
- [MVP Plan](docs/mvp.md)
- [Remote File Editing Design](docs/remote-file-editing.md)
- [Language Agent Strategy](docs/language-agent-strategy.md)
- [Technology Stack](docs/tech-stack.md)
- [Risks](docs/risks.md)
- [ADR 0001: Use OpenSSH for MVP](docs/adr/0001-use-openssh-for-mvp.md)

## Development

Install the Tauri system prerequisites first:

- [Setup](docs/setup.md)

Install frontend dependencies:

```sh
npm install
```

Run the frontend only:

```sh
npm run dev
```

Build the frontend:

```sh
npm run build
```

Check the Rust backend:

```sh
cargo check --manifest-path src-tauri/Cargo.toml
```

Run the Tauri app during development:

```sh
npm run tauri dev
```
