# Risks

## Remote Save Corruption

Risk:

- network interruption or SFTP failure could damage a remote file

Mitigation:

- never write directly to target
- write a same-directory temp file
- rename only after successful upload
- keep old metadata and re-stat after save

## SSH Compatibility

Risk:

- jump hosts, agents, config includes, and proxy commands are hard to implement
  correctly

Mitigation:

- use system OpenSSH for MVP
- do not parse and reimplement config for actual connection behavior

## Large File Freezes

Risk:

- opening huge files in CodeMirror can freeze UI or consume too much memory

Mitigation:

- stat before open
- warn before opening files larger than 5 MiB
- default confirmed large log files to readonly paged view that opens with a
  32 KiB tail read and fills the current 128 KiB page in the background
- stream growing logs through SFTP polling with a 256 KiB per-poll read limit
  and a 2 MiB frontend buffer limit
- keep full editing as an explicit opt-in
- virtualize file tree and search results

## Encoding Corruption

Risk:

- non-UTF-8 files may be decoded incorrectly and saved back corrupted

Mitigation:

- detect invalid UTF-8
- show explicit encoding state
- avoid silent conversion
- preserve BOM and line endings

## Scope Creep

Risk:

- Python, Notebook, LSP, Git, and terminal work can distract from stable editing

Mitigation:

- keep v0.1 focused on file editing
- add optional workflows only after editing is reliable

## Remote Agent Creep

Risk:

- adding an agent too early recreates VS Code Remote SSH pain

Mitigation:

- no mandatory remote agent in MVP
- future agent must be optional and small

## SFTP Semantics

Risk:

- not all SFTP servers support the same extensions or atomic behavior details

Mitigation:

- keep temp file in target directory
- prefer standard rename
- detect unsupported operations
- classify errors clearly
- add integration tests against common OpenSSH servers
