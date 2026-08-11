# Architecture

This document describes the current implementation. It records stable module
ownership and safety invariants; detailed state transitions belong in the
colocated tests next to each model.

## Runtime Shape

vcode is a local Tauri 2 application. Svelte and Monaco own the interactive UI;
Rust owns remote I/O and correctness-sensitive operations.

```text
Svelte 5 / Monaco / xterm
        |
        | Tauri commands, Channel output, lifecycle events
        v
Rust application state and command boundary
        |
        +-- Russh session + SFTP ------------ remote files
        +-- local ssh + PTY ----------------- remote shell
        +-- local ssh + JSON-RPC stdio ------ remote Codex app-server
```

There is no mandatory vcode process installed on the remote server. Terminal
and Codex are optional processes started through the user's existing SSH setup.

## Frontend Ownership

`src/App.svelte` is the composition root. It owns DOM bindings, dialogs, and
coordination between domains. Feature controllers own their canonical state
transitions, asynchronous effects, and request cancellation; App injects Tauri
APIs, browser adapters, and cross-feature callbacks into them. Pure state rules
and request freshness checks remain in colocated TypeScript models.

| Directory | Responsibility |
| --- | --- |
| `active-file/` | Editor/Viewer sessions, tab registry, dirty state, feedback |
| `agent/` | Codex workspace, app-server protocol, transcript and approvals |
| `api/` | Stable TypeScript types and Tauri command wrappers |
| `app/` | Application operation lock, global lifecycle events, and reactivity checks |
| `connection/` | Canonical host/directory workspace, connection effects, cancel, disconnect, and host-switch transitions |
| `directory/` | Directory session state and mutation refresh decisions owned by the connection workspace |
| `dialogs/` | Destructive, dirty, large-file, rename, and conflict prompts |
| `documents/` | Extension-based document routing decisions before a file enters an editor or preview |
| `downloads/` | Download-task lifecycle, recent records, and Downloads panel |
| `editor/` | Monaco lifecycle, document models, lazy language/worker loading |
| `large-file/` | Paged Viewer cache, incremental fill, stream state and runners |
| `layout/` | Resize constraints and pointer/keyboard lifecycle for sidebar, agent, and terminal panes |
| `open-file/` | Open intent, dirty-buffer coordination, stale request handling |
| `preview/` | Readonly document preview resources, image snapshot loading, Blob URL lifecycle, and preview UI |
| `save/` | Save, retry, remote-change, dirty prompt, and conflict workflows |
| `shared/` | Small formatting and remote-path helpers shared across domains |
| `status/` | Bottom status-bar projection |
| `terminal/` | Multi-session workspace, PTY lifecycle, input and output recovery |
| `tree/` | Lazy file-tree state, context menus, selection and keyboard behavior |

Svelte components render state and emit intent. They should not duplicate
enablement rules, remote safety decisions, or asynchronous freshness checks
already represented by a model.

`api/commandError.ts` is the frontend boundary for Tauri command failures. It
normalizes string, JavaScript `Error`, and structured Rust `CommandError`
payloads, validates save-conflict metadata before exposing it to persistence
workflows, and applies the shared binary/encoding open-file messages. Feature
controllers must not independently cast `kind` or `details` from unknown error
objects.

The application operation controller is the single writer for the global
connection lifecycle lock. It owns start, replace, and finish transitions and
reports rejected starts using the active operation label. Operation tokens are
generation-scoped, so a stale continuation cannot replace or finish a newer
operation. File-tree mutations and active-file persistence use their own
resource-scoped controllers; App derives each busy projection reactively from
the corresponding canonical state rather than maintaining synchronized flags.

The connection-dependent reset coordinator defines the teardown contract used
after the backend has disconnected an active host. It first invalidates pending
feature continuations and prompts, then clears task recovery and remote-process
workspaces, and clears the file view last. Agent panel invalidation always runs
before Agent process state is removed. Every reset step is attempted even if an
earlier one throws; failures are aggregated afterward. A failed reset prevents
the connection workspace from starting a replacement host, avoiding a partially
cleared old-host frontend being reused with a new backend connection.

The application lifecycle controller owns global shortcut and pointer routing,
Tauri task/process event subscriptions, the dirty-file window-close gate,
connection initialization, and top-level resource disposal. It receives only
narrow queries, handlers, platform adapters, and disposers; it does not own or
combine feature state. Mount and dispose are idempotent. If an asynchronous
Tauri listener registration completes after disposal, its returned unlisten
function runs immediately rather than leaking into a dead component. Concurrent
window-close requests share one dirty decision, and a failed window destroy can
be retried without bypassing unsaved-file protection.

The layout workspace controller owns sidebar width, Agent panel width, Terminal
height, the single active pointer resize, persistence, and global resize/blur
listeners. App supplies current DOM rectangles, viewport access, and storage as
browser adapters. The three pane-specific resize models remain pure and retain
their own bounds and keyboard rules. Pointer ids are checked before applying or
ending a drag, and disposal releases pointer capture and every global listener.

Connection and file workspaces have controller-owned canonical state. The
connection workspace contains host discovery, selected/connected host identity,
connection workflow, and `DirectorySession`. It also owns a generation-scoped
directory operation; directory navigation disables tree actions while leaving
the editor, Terminal, and Agent usable. Connection switching and disconnect
remain global and wait for that local directory operation to settle.
`connectionId`, `currentPath`, entries, and directory-change notifications in
App are read-only projections of that state. The controller owns connection
operation tokens and the exact disconnect/reset/connect sequence, so those
fields are never synchronized by independent App assignments.

The file workspace atomically owns the tab registry, per-tab Monaco live text,
per-tab save/remote-change feedback, concurrent open requests, and remote-change
request freshness. Active session, editor text, remote notice, and retry state
are selectors rather than writable App mirrors. Its controller retains or
removes associated per-tab state whenever the registry changes and reports
active-session changes to App through a narrow callback. Large Viewer state
remains outside the file controller because it has its own lifecycle and UI
ownership. Renaming sessions resets feedback only for the affected tabs; an
inactive rename cannot clear notices or retry state from the active tab.

The file view coordinator is the narrow integration boundary between that file
workspace, Monaco, and the Large Viewer. It captures dirty Monaco text before a
tab or mode transition, restores an uncached Viewer tab after Svelte has
rendered it, propagates rename/delete effects to both file sessions and Viewer
state, and selects the correct reload behavior for page or Stream mode. It owns
no file content, tab registry, Viewer cache, or remote effects of its own. Tab
activation is revalidated after the render tick, so a connection reset or a
newer activation cannot restore or announce an obsolete tab.

The file persistence controller orchestrates remote saves, metadata checks,
save-conflict decisions, reloads, and failed-save retries against that canonical
workspace. It owns a generation-scoped active-file operation for saves and
editor reloads; only the active editor/file view and connection safety gates
consume that busy projection. Metadata checks use the same private operation
for mutual exclusion but do not publish active-file busy to unrelated panes.
File contents, dirty state, metadata, and feedback remain in the file workspace.
A connection reset invalidates pending save/stat completions and dismisses a
pending conflict decision before clearing tabs. While that decision is open it
blocks duplicate save submissions. The public state contains the renderable
prompt while its Promise resolver remains private to the controller; App only
forwards the user's answer. App supplies the Monaco text snapshot, remote APIs,
and narrow Editor/Large Viewer reload adapters.

The dirty-file controller owns the unsaved-changes prompt lifecycle and the
sequential safety gates shared by tab close, rename, delete, host switch, and
window close. It delegates Save and Reload effects to the persistence controller
while file contents and dirty state remain canonical in the file workspace. A
connection reset cancels any pending dirty decision before tabs are cleared, so
an old dialog response cannot continue an operation against a replacement host.

The file open controller owns file-selection and Viewer intents, large-file
confirmation, Agent file-link metadata lookup, remote editor reads, and applying
concurrent results as foreground or background tabs. It reuses the file
workspace's open-request generation instead of maintaining a second request
registry. Large Viewer reads remain delegated to the large-file controller. The
controller exposes only renderable large-file prompt state and keeps its pending
resolver private. A connection reset atomically clears and cancels that prompt,
and both prompt and Agent-link continuations verify their originating connection
before opening a path on the active host.

The entry mutation controller owns Create/Rename prompt state, validation,
the tree-scoped `fileMutation` operation, dirty-file rename gates, and
connection/generation freshness. Create, rename, and delete share the same
generation-scoped mutation state, so tree actions and connection switching are
blocked while the affected remote mutation is active, but Terminal, Codex,
Downloads, and unrelated editor work remain usable. A successful remote create
or rename is the commit point: the prompt closes and renamed file sessions
update immediately. Directory refresh and opening a newly created file are
follow-up recovery steps, so their failure is reported without leaving a
duplicate mutation action available. Connection reset invalidates all pending
prompt, dirty-check, mutation, refresh, and open continuations.

The large-file workspace owns page mode, the visible window, page index,
scroll requests, neighboring-page cache, incremental page fill, prefetch, and
Stream state. Initial page reads and Stream startup use a generation-scoped
Viewer-local operation, so only Viewer controls are disabled; file navigation,
Terminal, Agent, and top-level actions do not inherit that busy state. Global
connection/save/delete operations still disable Viewer controls. Incremental
fill and prefetch do not hold either UI lock. Its controller also owns the
single Stream polling timer and all
freshness checks for delayed fill, prefetch, initial stream reads, and polls.
App injects remote stat/read functions, global-busy context, status output, and
two narrow file-session callbacks; it does not mirror operation, cache, or
Stream fields.

The delete workspace owns the selected destructive target, confirmation prompt,
task snapshot, error, terminal-task deduplication, and its single recovery poll
timer. It rejects progress from another task or connection and invalidates late
direct-delete results when the connection or prompt lifecycle changes. Recursive
delete retains the tree-scoped `fileMutation` operation through queued,
scanning, ready-to-confirm, and deleting phases, releasing it only after the
remote task reaches `completed`, `canceled`, or `failed`. Symlinks are deleted
as links and are never followed recursively. App only injects the remote
commands, operation lock, directory refresh, and file-session cleanup callback.
Connection reset clears the entire delete workspace, timer, and mutation token.

The download workspace owns the pending start request, active task snapshot,
terminal-task deduplication, recovery poll timer, bounded recent history, unread
count, and Downloads panel visibility. A start-in-progress flag prevents a fast
double action from registering two tasks before the first task id arrives.
History remains available across host switches, while an active old-host task is
recorded as canceled and all connection-bound task state is cleared.

The Agent panel controller owns panel visibility, the single-session open/show
workflow, and the canonical approval, reasoning, and model selections. Opening
from the file tree captures the requested CWD and current settings in the new
session. Once a session exists, toolbar and tree actions reuse it instead of
creating another session; hiding the panel does not stop its remote process.
Settings persist across host changes, but connection reset first invalidates
panel continuations and then lets the process controller clear connection-bound
sessions. A late detect or ensure-start result therefore cannot refresh or start
a session on the replacement host.

The Agent process controller owns Codex discovery freshness, per-session process
start requests, backend identity checks, Channel output, startup/exit drain
recovery, and process exits. During a drain it briefly buffers Channel chunks,
then merges both sources by serial before protocol parsing, preventing either
duplicate messages or loss of an early chunk. App receives only two narrow
callbacks: bootstrap a newly attached app-server and react after accepted output
has updated protocol state.

The Agent protocol controller separately owns JSON-RPC request ids, encoded
writes and outbound diagnostics, initialize/thread sequencing, turns and thread
resume, history/model requests, approval responses, and reactions after accepted
output changes protocol state. Every asynchronous write revalidates both the
frontend session and backend process identity before recording its result, so a
late completion after disconnect cannot mutate a replacement session. Protocol
reducers and message parsing remain pure in the Agent workspace model.

## Backend Ownership

The Rust command surface is registered in `src-tauri/src/lib.rs`.

| Module | Responsibility |
| --- | --- |
| `app/connection_manager.rs` | Single reserved connection slot and `Connecting -> Open -> Closing` resource boundary |
| `app/state.rs` | Registries for connect attempts, tasks, terminals, and agents |
| `app/commands.rs` | Coarse Tauri commands and resource ownership checks |
| `app/local_open.rs` | Restricted opening of local download directories |
| `ssh/` | OpenSSH config resolution and Russh/SFTP connection creation |
| `remote_fs/` | Listing, metadata, open, paged reads, save, delete, and download |
| `terminal/` | Remote PTY processes, input writers, output channels, recovery buffer |
| `agent/` | Remote Codex discovery, process lifecycle, JSON-RPC byte transport |
| `platform.rs` | Linux WebKitGTK setup, including local development proxy isolation |

Backend resources carry a `connection_id`. A connect attempt reserves the only
connection slot before SSH/SFTP work starts. Its attempt id remains the
connection id after SFTP is published, so a canceled or failed attempt cannot
complete into a later reservation. Long-lived delete/download tasks, terminals,
and Codex processes are registered while holding an open-connection guard.
Ordinary SFTP commands keep that guard until their remote call completes;
disconnect first marks the connection Closing, which blocks new SFTP access and
waits for active command or registration guards to finish. It then requests
long-task cancellation, stops processes, and removes the SFTP handle. Delete
and Download retain a guard only through worker registration; their workers are
cancelable after the guard is released.

Terminal and Codex startup uses the same two-phase ownership boundary. The
resource is first registered as `Starting` while the connection is open, then
the local SSH/PTY or app-server process is created, and finally it is attached
with both its resource id and `connection_id`. Disconnect removes all
connection-owned startup records before stopping processes. If a slow startup
returns after that removal, attach fails and the unowned process is dropped,
which kills the child instead of allowing it to survive on the old host.
Codex detection is read-only and may outlive a switch, so its result is
accepted only after the original connection id is confirmed open again.

## Connection Lifecycle

Only one connection is allowed by both the frontend and the backend. The backend
rejects a second attempt while the slot is Connecting, Open, or Closing, before
starting another SSH handshake.

The backend resource lifecycle is:

```text
absent -> Connecting -> Open -> Closing -> absent
             |
             +---- cancel/failure --------> absent
```

Only Open connections can serve SFTP commands or register tasks and remote
processes. Finishing and canceling require the original connection id and
expected phase, so a late completion cannot alter a newer reservation.

The frontend interaction workflow is:

```text
idle -> starting -> connecting -> connected
                    |              |
                    v              v
                 stopping      disconnecting
                                   |
                                   v
                                  idle
```

Starting Connect while already connected is a switch, including when the same
host is selected:

1. Resolve every dirty editor session.
2. Call `disconnect_host` with the captured old `connection_id`.
3. Clear frontend state owned by that connection, including file, Terminal, and
   Codex sessions.
4. Start the target host connection.
5. Publish the new `connection_id` only after SFTP is ready.

If old-host disconnect fails, the target connection is not started. If the old
host disconnects but the target fails, the app remains explicitly disconnected.

Connection attempts, directory loads, file opens, saves, and Codex requests use
generation/request identifiers. A late result is ignored unless it still
matches the captured connection, path, session, and generation.

The backend connection lifecycle is deliberately smaller than the frontend
workflow:

```text
Open -> Closing -> removed
```

`Open` permits SFTP access and long-lived resource registration. `Closing`
rejects both. A one-shot SFTP command that cloned the open handle before Closing
may finish while disconnect cleanup runs; frontend generation checks prevent its
late result from entering a new connection. Disconnect requests cancellation
for every owned delete/download worker and waits for all handles concurrently
for up to two seconds. Remaining workers are aborted and awaited before their
task records and the SFTP connection are removed.

## Remote File Tree

The tree lists only requested directories. Expanded children are cached with a
soft limit of 24 loaded directories and pruned when detached from the visible
tree. There is no recursive workspace scan or watcher.

Selection and activation are separate: a single click selects, the directory
chevron expands, and a double click enters a directory or opens a file. Context
menus are derived from the current pointer target so blank-tree and entry
actions cannot reuse stale menu state.

Remote paths are passed as structured command parameters. Rust validates child
names and destructive targets. Shell command strings are not used for SFTP file
operations.

## Open, Edit, and Save

The open pipeline is:

```text
listed metadata -> size decision -> backend stat/read -> binary check
                -> UTF-8 decode -> line-ending detection -> file session
```

Normal editing supports UTF-8 and UTF-8 with BOM. An invalid UTF-8 file is not
opened in Monaco. Binary detection samples up to 8 KiB and rejects NUL or a high
ratio of suspicious control bytes.

Each tab is a file session containing path, metadata, encoding, line ending,
mode, editor text, document/change versions, and dirty state. Monaco model text
is retained per session inside the canonical file workspace so inactive tabs
preserve undo history and view state.
Normal editor opens may be pending concurrently. Every request remains valid
until it settles or the connection is invalidated, while only the newest request
may take focus. Older successful results add background tabs without replacing
the active tab, regardless of network completion order.

Saving is correctness-sensitive and stays in Rust:

1. Stat the target and require a regular file.
2. Compare current size and available mtime with metadata captured on open or
   the last successful save.
3. Stop with a structured conflict unless the user explicitly chose overwrite.
4. Encode text while preserving UTF-8 BOM and the selected line-ending mode.
5. Write a uniquely named temporary file in the target directory.
6. Apply the original permission bits when available.
7. Rename the temporary file over the target.
8. Return fresh metadata to the owning file session.

Failures before rename attempt best-effort temporary-file cleanup. The current
implementation does not fsync the remote temporary file and does not use a
content hash for conflict detection.

## Large File Viewer

Files at or above 5 MiB require an explicit View/Edit/Cancel decision. Viewer is
readonly and avoids loading the complete file into Monaco.

Page mode uses:

- 128 KiB logical pages
- 32 KiB initial and incremental reads
- tail-first opening for the last page
- direct page jumps
- up to three cached neighboring pages in each direction
- a 1 MiB backend cap per generic range request

Stream mode polls metadata every second. It reads at most 256 KiB per poll and
keeps at most 2 MiB in the frontend buffer. Growth appends data; truncation or
rotation resets to the current tail. Pause/Resume controls polling, while Follow
controls scroll behavior.

## Document Routing and Preview

`documents/documentRouter.ts` makes the first routing decision from the remote
entry name and metadata. The router currently recognizes PNG, JPEG, GIF, and
WebP as the single `image` Preview kind; it does not treat SVG as a trusted
image document. The extension is only a hint. `preview/image/imageMime.ts`
checks the returned bytes against image signatures before a Blob URL is made.

The image path is deliberately separate from Monaco and the Large Viewer:

```text
FileTree -> DocumentRouter -> preview FileSession
         -> PreviewWorkspace -> stat -> fixed SFTP snapshot
         -> magic validation -> Blob URL -> ImagePreview
```

`PreviewWorkspaceState` stores only the session id, path, metadata, phase,
detected MIME type, error, and object URL. It never stores the original byte
array. Every load is tied to the connection id, session id, path, and request
generation. A result that arrives after a tab close, rename, host switch, or
newer load is discarded; any object URL created by such a result is revoked.
Closing a tab, deleting a path, clearing the workspace, or disconnecting also
revokes all URLs owned by the affected sessions.

The Rust `read_remote_snapshot` command is bounded and consistency-oriented:
it stats before reading, reads exactly the observed size, stats again, and
rejects a size or available-mtime change. The caller's limit is capped by the
backend's 64 MiB hard limit. Raw bytes use Tauri's binary IPC response rather
than Base64 or JSON arrays. A file that grows while being read therefore does
not leave a preview request waiting on a moving EOF and does not silently show
an unverified partial image.

CSV and TSV use the same Preview session and resource owner but a different
payload path. `read_remote_byte_range` validates the expected size and mtime
before and after each bounded read, then returns at most 1 MiB of raw bytes.
The frontend requests 256 KiB at a time, carries a `TextDecoder` across byte
ranges, and feeds the text into a stateful quoted-delimited parser. The parser
supports commas or tabs, CRLF, quoted delimiters, multiline quoted fields, and
escaped quotes without requiring the complete source file in memory.

The first complete record becomes the header. The table stores parsed rows,
not source bytes, and renders only the visible fixed-height rows plus a small
overscan window. Scrolling near the end requests the next range. The current
MVP limits a Preview to 256 MiB of remote source, 128 columns, and 20,000
retained rows; reaching a row or column limit stops loading and labels the
preview as truncated. These limits protect the UI while leaving the original
remote file untouched.

`.xls` and `.xlsx` workbooks use the same Table Preview component and a Rust
workbook command. The command reads a fixed 64 MiB-or-smaller SFTP snapshot.
XLSX files receive a ZIP entry and expanded-size preflight, then every
worksheet XML cell reference is checked before calamine builds its range. XLS
files use calamine's legacy BIFF reader and are checked against the same
worksheet row, column, and cell budgets after parsing. Parsing runs in
`spawn_blocking` so workbook work does not block the async SFTP runtime.

The frontend requests one worksheet page at a time: 512 rows and at most 128
columns. The workbook result contains sheet names, dimensions, generated
column labels, and the requested cell strings. Switching sheets starts a new
generation and discards the old page; scrolling near the bottom requests the
next row page. Cached formula results may be displayed as values, but vcode
does not execute formulas, macros, external links, or workbook actions.

`.npy` files use a separate Array Preview record and component. Rust reads and
parses at most a 1 MiB header prefix with `npyz`, validates the declared shape,
fixed-width dtype, data offset, and file snapshot, then reads at most a 1 MiB
row page. For rank two and above, the request selects a row axis, a column
axis, and fixed indices for all remaining axes. Strides are computed from the
NPY C/Fortran storage order; contiguous selections use one range, while sparse
selections use bounded row ranges. The frontend receives only formatted cell
strings and metadata; it does not retain the source bytes. Pages contain at
most 512 rows and 256 displayed columns, retained rows are capped at 20,000,
and fixed-height rows are virtualized.

Array Preview supports scalar and numeric arrays of any rank up to the bounded
backend rank limit, including bool, 8/16/32/64-bit integers, float16/32/64,
and complex64/128. Data and Plot are two views over the same loaded page model;
Plot currently draws up to 16 real-valued columns and does not request a second
copy of the array. It rejects object arrays because they require pickle,
rejects structured dtypes, and does not execute Python. Every page read
validates the expected size and available mtime before and after SFTP I/O, so
changed files cannot be combined into one preview.

`.pt`, `.pth`, and `.bin` are routed to the read-only checkpoint inspector as
candidate extensions. The Rust command first validates a fixed remote snapshot,
then reads only a bounded prefix and ZIP tail/central directory. ZIP entries
are scanned only in Rust to locate `data.pkl` and aggregate storage metadata;
the internal archive listing is not sent to the UI. A `.bin` file is not trusted
from its extension alone: its content must have a ZIP or legacy pickle
signature.

For ZIP checkpoints, the backend reads and expands only `data.pkl`, with 64 MiB
compressed and expanded limits. A restricted pickle VM handles bounded protocol
2-5 structural opcodes. It constructs dictionaries, lists, tuples, sets,
scalars, `OrderedDict` values, object build state, persistent storage IDs, and
PyTorch tensor rebuild descriptions. `GLOBAL`, `REDUCE`, and `NEWOBJ` never
invoke Python or native code: unknown callables remain symbolic nodes with
inspectable arguments. The VM caps operations, stack and memo sizes, individual
strings/bytes, tree depth, and output nodes. No remote Python process is started.

The frontend receives a flat parent-linked value table and renders only visible
28 px tree rows. Selecting a scalar shows its value. Selecting a tensor starts a
separate, local detail request with Data and Plot views; two axes can be selected
and all remaining dimensions are fixed by index. Tensor pages contain at most
512 rows and 256 columns, use fixed-height virtual rows, retain at most 20,000
rows and one million cells, and read no more than a 1 MiB storage span. Adjacent
rows are appended on demand without making the whole preview workspace busy.
Plot rendering samples large retained pages to a bounded point count rather
than drawing every cell.

The tensor request contains only a node ID and display selection. Rust re-reads
the fixed snapshot metadata and derives dtype, shape, stride, storage key,
storage size, and storage offset from the backend-owned parsed tree;
frontend-supplied storage descriptors are never trusted. Up to four prepared
checkpoint snapshots are retained per application process, keyed by connection,
path, size, and mtime. The cache includes the validated central directory,
parsed value tree, and lazily resolved storage payload offsets. It is disabled
when mtime is unavailable and cleared for a connection before disconnect
finishes. A cache miss rebuilds the same safe snapshot before reading values.
On a cache hit, the command validates metadata before and after the complete
operation instead of repeating two metadata round trips around every small
header and payload read.

The full strided layout is checked against the declared storage before a range
is read. Only uncompressed ZIP storage members support random range preview.
Supported scalar decoding includes bool, fixed-width integers,
float16/bfloat16/float32/float64, and complex64/complex128. The value tree
remains capped at 50,000 nodes and depth 64. Legacy pickle checkpoints remain
identified but unsupported. The central directory is capped at 16 MiB,
checkpoint source size at 1 TiB, and each SFTP range at 1 MiB.

## Delete and Download Tasks

Recursive delete uses SFTP and never invokes `rm -rf`. The UI first requests a
non-destructive preview that counts the selected directory's immediate files,
folders, and symlinks, then requires explicit confirmation before execution.
The execution walks the full tree, checks cancellation between operations,
removes files and symlinks as entries, and removes directories after their
children. It never follows a symlink target. Root-like and traversal-shaped
destructive paths are rejected in Rust.

The direct `delete_entry` backend command accepts only regular files and
symlinks. It rejects directories, so recursive deletion cannot bypass the
preview and confirmed delete-task transition even if a caller skips the normal
frontend workflow.

The frontend delete controller preserves the same gate explicitly:

```text
prompt -> queued/scanning -> readyToDelete -> deleting -> terminal
                               |                 |
                               +-- cancel -------+-- request stop
```

Files and symlinks use the direct non-recursive command. Directories always use
the task path, and `confirm_delete_task` is callable from the UI only while the
accepted snapshot is `readyToDelete`. Tauri events are primary; monotonic
snapshot acceptance and paced polling recover missed events without allowing
an older poll response to replace newer progress. Completed, canceled, and
failed tasks refresh the affected directory once; duplicate terminal events do
not repeat cleanup.

Downloads are written below `~/Downloads/vcode/<host>/`. Existing local names
are not overwritten; unique suffixes are generated instead. Directory downloads
are iterative and cancellable. Symlink roots are rejected and nested symlinks
are counted and skipped. The local "open folder" command canonicalizes the
directory and rejects paths escaping the vcode download root, including symlink
escapes.

The frontend accepts download progress only when the task id, connection id,
and remote root all match the active task. Progress counters and task phases
advance monotonically, so a delayed poll cannot overwrite a newer event. The
controller records terminal output before best-effort backend dismissal and
keeps completed, canceled, and failed records available in the Downloads panel.

Task events provide the normal progress path. Snapshot polling remains a
recovery mechanism for missed events. Disconnect requests cancellation for all
active tasks owned by the connection, drains or aborts their worker handles,
and removes their task records before the connection finishes Closing. A worker
handle that arrives after cancellation is rejected and aborted at registration.

## Integrated Terminal

The frontend models Terminal as a workspace of independent sessions. Each
session has a stable frontend id, optional backend terminal id, cwd, title,
emulator output state, and lifecycle generation. xterm instances remain mounted
while inactive so switching sessions preserves emulator state.

Rust starts an SSH PTY through `portable-pty`. Output is pushed through a Tauri
Channel. A bounded ring buffer and `drain_terminal_output` recover startup races
or missed chunks; fixed polling is not the normal output transport. Input is
serialized per session and terminal resize requests are clamped in Rust.

## Remote Codex

Codex is optional and scoped to the active SSH connection. Discovery checks the
remote interactive/login environment for a CLI that supports `app-server`,
including compatible binaries bundled with a remote VS Code extension.

Rust starts the remote app-server over SSH and transports its newline-delimited
JSON-RPC messages. The frontend process controller validates the active
connection and backend identity, rejects stale discovery/start results, and
combines push delivery with serial-based drain recovery. The protocol controller
owns outbound initialization, persistent thread start/resume, history/model
requests, turns, approvals, and diagnostics. The Agent workspace model parses
inbound token usage and streamed transcript items. Unknown protocol messages
remain visible in diagnostics instead of crashing the session.

Normal Codex settings default to workspace-write with network enabled. Approval
profile, model, and reasoning effort are explicit UI settings. Credentials and
history stay on the server; vcode does not copy or edit remote authentication
files. Codex writes are treated as external changes, so the normal save conflict
rules still protect dirty editor buffers.

## Safety Invariants

Changes must preserve these rules:

- The frontend never decides that a remote write or destructive path is safe;
  Rust validates it again.
- Destructive recursion uses symlink metadata and never follows symlink targets.
- A save does not write directly into the target file.
- Stale asynchronous results cannot update a newer connection, path, or tab.
- Disconnect cleans every backend resource owned by that connection.
- Large files do not enter Monaco without an explicit user choice.
- Non-UTF-8 and likely binary files are not silently edited or rewritten.
- Terminal and Codex output use push delivery with bounded recovery buffers.
- Optional remote processes are user initiated and stopped on disconnect.
- Normal connection and file browsing do not trigger indexing, package
  installation, language servers, Git scans, or Python environment probing.

## Current Boundaries

There is no `.xlsb` or `.ods` workbook viewer, LSP, notebook runtime, Python
runner, debugger, extension host, workspace search, file watcher, automatic
recovery persistence, or Git UI.
Monaco contributes local editing and syntax services only. A future remote
capability must remain optional and must not enlarge the baseline connect/open
path.
