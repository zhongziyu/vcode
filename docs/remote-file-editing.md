# Remote File Editing Design

Remote file editing is the core of vcode. It must be safer than a naive SFTP
overwrite.

## Current MVP Implementation

Implemented now:

- opens UTF-8 and UTF-8-with-BOM text files through SFTP
- rejects likely binary files before decoding
- rejects files larger than 8 MiB for normal editing
- detects LF, CRLF, CR, and mixed line endings
- preserves UTF-8 BOM state and original line ending mode on save
- checks size and mtime before save
- writes a same-directory temp file before renaming it over the target
- preserves existing permission bits on the temp file where SFTP allows it
- removes the temp file on write/chmod/rename failure when possible
- edits files in a CodeMirror 6 editor surface
- supports `Ctrl+S`/`Cmd+S` save from the editor or app window
- lazily loads CodeMirror language support for common file types
- shows encoding, line ending style, and file size in the status bar
- warns before discarding unsaved changes when switching files or connections
- shows a save conflict dialog with reload, overwrite, and cancel choices
- creates files/directories and renames remote entries from the file tree

Not implemented yet:

- readonly large-file viewer
- non-UTF-8 encoding decode/encode
- fsync before rename
- hash-based small-file conflict detection

## Open Pipeline

Opening a file should follow this flow:

```text
stat target
  |
  v
check size threshold
  |
  v
read prefix
  |
  v
binary detection
  |
  v
read full file if allowed
  |
  v
decode text
  |
  v
detect line endings
  |
  v
return OpenFileResult
```

## Size Policy

Suggested defaults:

| File size | Behavior |
|---:|---|
| 0 - 5 MB | normal editable file |
| 5 - 20 MB | editable, but disable expensive editor features |
| 20 - 100 MB | readonly viewer by default |
| 100 MB+ | metadata view plus head/tail support later |

The exact thresholds should be configurable later.

## Binary Detection

Before reading the full file:

- read the first 8 KiB to 16 KiB
- run binary detection
- if likely binary, do not open in the text editor

Binary file UI should offer:

- copy remote path
- download later
- open as text anyway

## Encoding Policy

MVP baseline:

- support UTF-8
- support UTF-8 with BOM
- detect non-UTF-8 and avoid silent corruption

Near-term enhancement:

- use `encoding_rs` for decode/encode
- use `chardetng` for guesses
- show guessed encoding explicitly

Save must preserve:

- original encoding
- BOM presence
- line ending style

## Line Ending Policy

Detect line endings on open:

- LF
- CRLF
- CR
- mixed

Default save should preserve the dominant original style. Mixed endings should
be shown in the status bar and preserved as much as practical.

## Metadata Captured On Open

Each opened document should store:

- path
- size
- mtime
- permissions
- uid/gid if available
- encoding
- BOM flag
- line ending style
- readonly flag

This metadata is included in every save request.

## Save Pipeline

Saving must avoid direct target overwrite.

```text
save request
  |
  v
stat target
  |
  v
compare with expected metadata
  |
  v
if conflict: stop and return Conflict
  |
  v
encode text using recorded encoding
  |
  v
write same-directory temp file
  |
  v
set permissions on temp file
  |
  v
optional fsync if backend supports it
  |
  v
rename temp -> target
  |
  v
stat target
  |
  v
return new metadata
```

Temp file naming:

```text
.<basename>.vcode-tmp-<uuid>
```

The temp file must be in the same directory as the target so `rename` can be
atomic on the remote filesystem.

## Conflict Detection

MVP conflict identity:

- size
- mtime

Small-file enhancement:

- hash at open
- hash before save

Conflict result should allow the frontend to present:

- reload remote
- overwrite remote
- save as another path
- cancel

Overwrite must be an explicit user action.

## Failure Handling

Failure before rename:

- original target should remain unchanged
- temp file should be removed if possible
- if cleanup fails, report temp path in details

Failure during rename:

- stat target
- stat temp
- report uncertain state if needed

Failure after rename:

- target likely changed
- refresh metadata before updating UI

## Permission Handling

When saving an existing file:

- preserve existing permissions where supported
- do not invent executable bits
- if permissions cannot be set on temp file, still try safe save only when it
  will not reduce safety

When saving a new file:

- use server default permissions
- later allow configurable default mode

## Error Categories

User-facing errors should be classified:

- connection lost
- authentication failed
- permission denied
- not found
- path is directory
- file too large
- binary file
- unsupported encoding
- conflict
- disk full
- remote command unavailable
- unknown SFTP error

Each error should have:

- short message
- detailed message
- optional technical details for logs
- suggested action where useful
