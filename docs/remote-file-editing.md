# Remote File Editing Design

Remote file editing is the core of vcode. It must be safer than a naive SFTP
overwrite.

## Current MVP Implementation

Implemented now:

- opens UTF-8 and UTF-8-with-BOM text files through SFTP
- rejects likely binary files before decoding
- warns before opening files larger than 5 MiB
- defaults larger confirmed files into readonly large-file view
- reads large-file view pages through bounded SFTP offset reads
- detects LF, CRLF, CR, and mixed line endings
- preserves UTF-8 BOM state and original line ending mode on save
- checks size and mtime before save
- writes a same-directory temp file before renaming it over the target
- preserves existing permission bits on the temp file where SFTP allows it
- removes the temp file on write/chmod/rename failure when possible
- edits files in a CodeMirror 6 editor surface
- views large files outside CodeMirror with a small tail-first page read that
  automatically fills the current 128 KiB page in the background
- streams large logs through SFTP polling with pause/resume, follow mode, and a
  bounded frontend buffer
- supports `Ctrl+S`/`Cmd+S` save from the editor or app window
- lazily loads CodeMirror language support for common file types
- shows encoding, line ending style, and file size in the status bar
- warns before discarding unsaved changes when switching files or connections
- shows a save conflict dialog with reload, overwrite, and cancel choices
- creates files/directories and renames remote entries from the file tree
- serializes safety failures as `binaryFile` and `unsupportedEncoding`

Not implemented yet:

- command-channel `tail -F` stream backend
- non-UTF-8 encoding decode/encode
- fsync before rename
- hash-based small-file conflict detection

## Open Pipeline

The current MVP follows this flow:

```text
read listed metadata in UI
  |
  v
warn if file is larger than 5 MiB
  |
  v
choose view or edit
  |
  v
view path: read bounded SFTP page window
  |
  v
binary detection on window bytes
  |
  v
decode page window as UTF-8 or UTF-8 lossy
  |
  v
return FileWindowResult

stream path:
  |
  v
stat path through SFTP
  |
  v
if file grew, read bounded delta window
  |
  v
append to bounded frontend stream buffer
  |
  v
poll again while running

edit path:
  |
  v
backend stat target
  |
  v
read full file after explicit edit confirmation
  |
  v
binary detection on file bytes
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

Current defaults:

| File size | Behavior |
|---:|---|
| 0 - 5 MiB | normal editable file |
| 5 MiB+ | prompt, default to readonly large-file view |

The large-file view uses fixed 128 KiB byte pages. It shows the current page and
total page count, and supports direct page jumps. Opening a page first reads
32 KiB from the top, except tail opens with the final 32 KiB of the last page
for fast first paint. After that first read renders, it fills the current page
in 32 KiB background chunks up to 128 KiB and opportunistically caches up to
three 128 KiB pages before and after the current page. The backend clamps each
window request to at most 512 KiB. Users can still choose full editing
explicitly, but that path can be slow for very large logs because it reads the
whole file into CodeMirror.

Stream mode uses SFTP polling instead of a remote shell command. It polls
metadata once per second, reads at most 256 KiB of new content per poll, and
keeps at most 2 MiB of decoded text in the frontend stream buffer. If a file
grows faster than the read limit, stream mode skips older backlog and records
the skipped byte count instead of freezing the UI. If the remote file shrinks,
stream mode treats it as truncation/rotation and resets to the current tail.

## Binary Detection

Current MVP behavior:

- large-file view reads a bounded window after the 5 MiB confirmation flow
- run binary detection on the first 8 KiB sample of the file bytes
- if likely binary, do not open in the text editor

Future binary file UI should offer:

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
