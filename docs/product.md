# vcode Product Notes

## Goal

vcode is a lightweight remote file editor for people who frequently edit files
on SSH servers and find full remote IDEs too slow or too heavy.

The main promise is:

> Open remote files quickly and save them safely without installing a large
> remote IDE server.

## Non-Goals

The MVP is not trying to be:

- a full VS Code replacement
- a full terminal emulator suite
- a full JupyterLab replacement
- a full Python IDE
- a language-server platform
- a plugin marketplace
- a remote container/devcontainer manager

These features may be added later, but they must not make basic remote file
editing slower or less reliable.

## Target User

The first user is a developer who:

- connects to Linux servers through SSH
- already has `~/.ssh/config`, keys, jump hosts, or ssh-agent configured
- edits config files, scripts, logs, small source files, and project files
- wants less startup cost than VS Code Remote SSH
- prefers predictable manual actions over background automation

## Design Principles

### SSH-first

The remote server is treated as the source of truth. vcode connects with SSH and
uses SFTP for file operations.

### No Surprise Work

vcode should not scan, index, install, or start expensive services unless the
user explicitly asks.

### File Safety Before Features

Reliable open/save behavior matters more than language intelligence.

The editor must protect against:

- partial writes
- remote file conflicts
- accidental binary edits
- huge file freezes
- encoding corruption
- unclear permission failures

### Optional Power

Future features like Python execution, notebooks, search, and a tiny remote
agent should be optional and lazy.

## Product Shape

The first useful screen should be the actual remote workspace:

- connection selector
- file tree
- editor tabs
- status bar
- error/toast area

No marketing landing page is needed inside the app.

## Differentiation

Compared with VS Code Remote SSH:

- less remote setup
- no extension host by default
- no automatic project indexing
- fewer background processes

Compared with SFTP clients:

- stronger text editing model
- safer save path
- code-aware editor basics
- better conflict handling

Compared with JupyterLab:

- SSH connection and remote file editing come first
- notebook support is a later optional workflow

