# ADR 0001: Use OpenSSH For MVP

## Status

Accepted for MVP.

## Context

vcode needs to connect to real SSH servers used by developers. Those
connections often depend on existing OpenSSH behavior:

- host aliases
- `~/.ssh/config`
- `Include`
- `ProxyJump`
- `ProxyCommand`
- ssh-agent
- private key formats
- known hosts
- ControlMaster

Pure Rust SSH libraries are attractive, but full OpenSSH compatibility is a
large task and not the main MVP risk.

## Decision

The MVP will use system OpenSSH through Rust wrappers.

Planned libraries:

- `openssh` for SSH sessions and commands
- `openssh-sftp-client` for SFTP operations

The app may parse SSH config later for UI convenience, but actual connection
behavior should be delegated to OpenSSH.

## Consequences

Benefits:

- high compatibility with existing developer setups
- less authentication complexity
- faster path to a usable MVP
- better support for jump hosts and agents

Tradeoffs:

- depends on OpenSSH being available locally
- native Windows behavior may need extra validation
- less direct control than a native SSH stack
- some operations go through subprocess/session management

## Future Revisit

After the editor core is stable, vcode can add a native backend:

- `russh`
- `russh-sftp`

That backend should be optional. OpenSSH should remain available for maximum
compatibility.

