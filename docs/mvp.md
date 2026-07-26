# vcode MVP Plan

## MVP Definition

The MVP is successful when vcode can be used as a reliable daily remote text
file editor over SSH.

Notebook, Python execution, LSP, Git UI, and remote agents are not part of the
first milestone.

## v0.1: Stable Remote Editing

Required features:

- read SSH hosts from the user's existing OpenSSH setup
- connect to an SSH host
- browse remote directories lazily
- open UTF-8 text files
- detect likely binary files
- protect against large file freezes
- edit with Monaco Editor
- save with conflict detection
- save through same-directory temp file and rename
- show clear errors for permission, connection, conflict, and size problems

Suggested first UI:

```text
+----------------------------------------------+
| connection bar / status                      |
+--------------+-------------------------------+
| file tree    | editor tabs                   |
|              +-------------------------------+
|              | Monaco editor                 |
+--------------+-------------------------------+
| status bar: path, encoding, line ending, save |
+----------------------------------------------+
```

## v0.1 Acceptance Tests

The MVP should pass these manual tests before it is considered usable:

- connect to a host defined in `~/.ssh/config`
- expand a remote directory with thousands of files without freezing the UI
- open and save a small text file 100 times without corruption
- open a binary file and refuse normal text editing
- warn before opening a file larger than 5 MiB
- open a large text/log file in readonly paged view after confirmation
- stream a growing log without unbounded frontend memory growth
- still allow full editing from the large-file prompt when explicitly selected
- detect when a remote file changed after it was opened
- avoid damaging the original file if the connection drops during save
- preserve line endings on save
- preserve file permissions on save where supported
- show a useful error when the remote user lacks write permission

## v0.2: Daily Use

Add workflow features after v0.1 is stable:

- multiple editor tabs
- dirty state and unsaved close confirmation
- delete with confirmation
- recent connections
- recent directories
- recent files
- copy remote path
- refresh directory
- simple app settings

Already implemented from this group:

- create file
- create directory
- rename
- optional multi-terminal panel

## v0.3: Efficient Navigation

Add navigation and search:

- quick open by filename within loaded directories
- remote `rg` search, manually triggered
- search result navigation
- small-file hash conflict detection
- conflict diff view
- non-UTF-8 open flow with explicit encoding choice
- operation log panel

## v0.4: Optional Python Workflow

Only after the editor core is stable:

- run current Python file
- run selected code in remote shell
- support `# %%` cell execution
- connect to an existing Jupyter server
- optional SSH tunnel helper
- basic `.ipynb` open/run/save

These features must be lazy and optional.

## What Not To Build In MVP

Do not build these in v0.1:

- plugin system
- LSP
- debugger
- full terminal multiplexer
- Git graph UI
- Notebook UI
- Python environment manager
- remote indexing
- remote agent
- Monaco VS Code compatibility layer
- file watcher
- automatic formatter

## Performance Rules

MVP performance comes from restraint:

- list only the directory the user expands
- do not recursively scan a workspace
- do not start language servers
- do not probe Python or notebook environments
- do not run Git status on the whole repository automatically
- do not read huge files into Monaco
- do not keep polling large directory trees
