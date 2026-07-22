# Editor State

This document records the active-file state rules for vcode. The goal is to keep file editing predictable while the UI grows toward multi-tab editing, recovery, save retries, and remote-change notices.

## Source Of Truth

`src/lib/active-file/fileSession.ts` is the source of truth for the active file session.

It owns:

- `path`
- `metadata`
- `encoding`
- `lineEnding`
- `mode`
- `editorText`
- `editorDocumentVersion`
- `editorChangeVersion`
- `dirty`

`src/App.svelte` may keep derived read variables such as `activePath`, `activeMetadata`, `activeMode`, `dirty`, and `editorDocumentVersion`, but App should not directly assign to those fields. Low-level file session transitions live in `fileSession` helpers such as:

- `openEditorFileSession`
- `openLargeFileSession`
- `markFileSessionDirty`
- `updateFileSessionMetadata`
- `renameFileSessionPath`
- `clearFileSession`

This makes the editing state machine testable without Tauri, SFTP, or Monaco.

`src/lib/active-file/activeFileEffects.ts` owns the small set of App-executable effects shared by active-file flows:

- invalidating open requests
- invalidating remote-change checks
- resetting stream state
- resetting the large-file cache

Active-file state itself is split across `fileSession.ts`, `fileSessionRegistry.ts`, and `fileSessionFeedback.ts`. `src/App.svelte` should keep effect execution in one local helper so opening, reloading, closing, renaming, and large-file view changes do not each hand-edit request freshness, stream state, and cache state in subtly different ways.

## Derived UI State

Do not call no-argument state helper functions from Svelte markup.

Avoid this pattern:

```svelte
<span>{activeTabLabel()}</span>
<FileTree canNavigateUp={canNavigateUp()} />
```

These helpers hide their real dependencies inside function bodies, which can make markup updates fragile after state refactors. Prefer explicit reactive variables:

```ts
$: canGoUp = Boolean(connectionId) && currentPath !== "/" && currentPath !== "";
$: activeTabText = activePath
  ? `${remoteBaseName(activePath)}${activeMode === "largeView" ? " (view)" : ""}`
  : "No file";
```

Then bind the variables:

```svelte
<span>{activeTabText}</span>
<FileTree canNavigateUp={canGoUp} />
```

Calling pure functions with explicit arguments is fine. For example, formatting `formatBytes(activeMetadata.size)` is acceptable because the reactive dependency is visible in the markup or reactive statement.

`src/lib/app/appReactivity.test.ts` guards against no-argument state helper calls returning to App markup.

## Editor Toolbar State

`src/lib/editor/editorToolbarModel.ts` owns the pure UI state for the active tab, Save, Check, Retry, and remote-change notice controls. `src/lib/editor/EditorToolbar.svelte` renders that state and emits user actions.

`src/App.svelte` should keep the actual behavior functions, such as save, close, check, and retry. App should not duplicate toolbar button enablement rules or notice labels in reactive statements. Keeping this as a model makes the current single active file easier to grow into multi-tab sessions later.

## Status Bar State

`src/lib/status/statusBarModel.ts` owns the pure text state for the bottom status bar, including host, path, editor metadata, large-view page metadata, and stream buffer summaries. `src/lib/status/StatusBar.svelte` should render only those four text fields.

`src/App.svelte` should pass raw state into the model instead of formatting status bar strings inline. This keeps directory, editor, large-view, and stream status text from becoming another mixed state machine inside App.

## File Tree State

`src/lib/tree/fileTreeModel.ts` owns the pure state for visible tree rows, selected row key, expanded directories, loading directories, lazily loaded child entries, and the soft cache limit for loaded tree directories.

`src/lib/tree/treeContextMenuModel.ts` owns the pure context menu rules for blank areas, files, directories, loaded directory refresh state, and viewer entry points.

`src/lib/tree/FileTree.svelte` should keep browser-coupled behavior such as focus, scroll, keyboard event handling, context menu positioning, clipboard writes, and invoking parent callbacks. Row generation, cache pruning, and menu item generation should go through models so virtual scrolling and richer keyboard navigation can be added without rewriting tree state rules.

Subdirectory loads inside the tree should use the per-path request generation helpers in `fileTreeModel.ts`:

- `beginFileTreeChildrenLoad`
- `applyFileTreeChildrenLoadSuccess`
- `applyFileTreeChildrenLoadFailure`

Do not apply `onLoadChildren` results directly. A slow child-load or refresh result should be ignored if the tree reset, the host session changed, the directory path detached from the visible tree, or a newer request for the same path started first.

`FileTree.svelte` receives a `treeSessionKey` from App and resets tree state when that key changes. This prevents expanded state, child caches, or in-flight child loads from crossing between SSH sessions even when two hosts report the same root path.

## Directory Session

`src/lib/directory/directorySession.ts` owns the pure state for the current remote directory: connection id, current path, top-level entries, directory load generation, and directory-change notices for cached tree folders.

`src/App.svelte` should keep SFTP calls such as `listDir`, but directory state changes should go through the directory session helpers:

- `connectDirectorySession`
- `resetDirectorySession`
- `beginDirectoryLoad`
- `applyDirectoryLoadSuccess`
- `resolveDirectoryLoadFailure`
- `beginDirectoryRefreshAfterChange`
- `markDirectoryChanged`

Every directory load captures the connection id, requested path, and generation before the backend call starts. When the result returns, App should apply it only if the request still matches the current directory session. This prevents slow directory reads, old connections, or later navigation from overwriting the current path and entries.

Current-directory refreshes after create/rename should use the same guarded load path. Changes in cached but non-active directories should emit a `DirectoryChange` notice so `FileTree.svelte` can refresh already loaded children without forcing navigation.

## Connection Workflow

`src/lib/connection/connectionWorkflow.ts` owns the pure state for SSH connection attempts: start generation, host alias, backend attempt id, and whether the attempt is starting, connecting, stopping, or waiting for an already-finished cancel result.

`src/App.svelte` should keep the actual backend calls:

- `startConnectHost`
- `runConnectHost`
- `cancelConnectHost`
- `disconnectHost`

Connection state changes should go through `connectionWorkflow.ts`. Every started attempt captures a generation and, once available, the backend attempt id. Late start, run, stop, or failure results must be ignored if they no longer match the current workflow state.

If `cancelConnectHost` reports that the attempt was canceled, App may clear `busy` and keep the app disconnected. If it reports that the connection already finished, App should not clear the attempt. It should move the workflow into the `finishing` phase and wait for the already-running `runConnectHost` result, because that result may still be a successful connection.

## App Operation Lock

`src/lib/app/appOperation.ts` owns the pure global operation lock. The current app still uses conservative single-operation locking, but the lock records why the app is busy instead of using anonymous boolean assignments.

`src/App.svelte` should derive `busy` from `appOperation`, and operations should use the local helpers around the model:

- `startOperation`
- `replaceOperation`
- `finishOperation`

Do not assign `busy = true` or `busy = false` directly. Every foreground async operation that blocks the UI should receive an `AppOperationToken`, and only the matching token should release the lock.

Connection Stop is the one foreground operation that intentionally changes the active operation while it is busy: it replaces `connecting` with `stoppingConnection`, and may then replace that with `finishingConnection` if cancellation reports the backend attempt already completed. This keeps the UI conservative while preventing late async results from clearing a newer or unrelated operation.

## Open File Workflow

`src/lib/open-file/fileOpenIntent.ts` owns the pure decision layer for file-open entry points:

- selecting a file from the tree
- opening a file explicitly with the large-file viewer
- mapping large-file prompt answers to executable open actions

It decides whether the App should cancel with status text, open in the editor, open in the viewer, or show the large-file prompt. It should not perform dirty-prompt handling or backend reads; `src/App.svelte` executes the returned intent action, asks dirty prompts, shows the large-file prompt, and then calls the editor or viewer loading flows.

`src/lib/open-file/fileOpenCoordinator.ts` owns the pure execution shape after an open intent exists. It maps an intent action plus the current dirty flag and whether dirty tabs can be preserved into one of:

- cancel with optional status
- show the large-file prompt
- optionally confirm dirty changes before an executable open
- execute an editor or viewer open

`src/App.svelte` should keep the actual dialog Promise lifecycle, dirty resolution, status assignment, and backend loading calls, but it should use the coordinator result instead of duplicating dirty-guard branching in each open entry point. Once editor live text is session-scoped, normal file opens should preserve dirty tabs instead of forcing a save/discard decision first.

`src/lib/open-file/openFileWorkflow.ts` owns the pure freshness rules for foreground remote file reads.

It covers:

- opening a file into the editor
- reloading the active editor file
- loading a foreground large-file viewer page

Every open request captures:

- request kind
- connection id
- path
- generation

`src/App.svelte` should still keep the actual backend calls:

- `openFile`
- `readFileWindow`

App should begin an open request before the backend read starts, use the captured connection id and path for the backend call, then apply the result only through:

- `resolveEditorOpenSuccess`
- `resolveLargeFileWindowSuccess`
- `resolveOpenFileFailure`

Late results must be ignored if the user disconnected, opened another file, changed viewer target, or the backend returned a different path than requested.

Closing the active file or resetting the connection should call `invalidateOpenFileRequests` so an in-flight open cannot resurrect stale content after the UI has been cleared.

Large-file background fill and neighbor prefetch still use `largeFileCacheModel.ts` generations and snapshots. The open-file workflow is for foreground reads that can change the visible active session.

## Editor Text

`FileSession.editorText` is the last loaded or successfully saved baseline text for the session. It is not updated on every keystroke.

`src/lib/editor/editorLiveText.ts` owns the session-scoped live editor text for dirty editor tabs that are not currently held only by the active Monaco instance. This live-text cache is keyed by `FileSessionId`, retained with the registry session ids, and cleared when a session is saved, reloaded, discarded, closed, or removed.

The active editor still reads its exact text from Monaco through:

```ts
currentEditorText()
```

Before tab switches, file opens, dirty prompts, and saves, `src/App.svelte` syncs the active dirty editor text into the live-text cache. It deliberately avoids syncing clean sessions so the cache does not duplicate every opened document. The derived `editorText` passed into `Editor.svelte` is:

```ts
getEditorLiveText(editorLiveTextState, activeSessionId, fileSession.editorText)
```

`Editor.svelte` receives `documentKey={activeSessionId}` in addition to path and document version, so switching between two sessions can select the correct Monaco document even when path/version values happen to match.

`src/lib/editor/editorDocumentModel.ts` owns the pure document-key, language-id, and retention rules for Monaco-backed editor documents. `Editor.svelte` keeps a Monaco model per editor session id, preserves cursor/selection/scroll view state per document, and disposes closed-session models after App passes the retained editor session ids. The component stays mounted while the large-file viewer is visible, but receives an empty active document in viewer mode so large-view files do not accidentally become Monaco editor models.

`src/lib/editor/monacoLoadPlan.ts` owns the pure load-plan rules for Monaco language contributions and worker labels. Editor startup registers core editor actions, but language contributions are loaded on demand when a file with that language is opened. A new Monaco model is created immediately with `plaintext` if the target language contribution is not ready yet, so file contents can render before syntax highlighting. Once the contribution finishes loading, `Editor.svelte` switches that still-current model to the target language. JavaScript and TypeScript language features share the TypeScript contribution, and the TypeScript worker is created only when Monaco requests the `javascript` or `typescript` worker label.

## Dirty Tracking

Monaco calls `onChange` when the document changes. App routes that to:

```ts
fileSession = markFileSessionDirty(fileSession);
```

`markFileSessionDirty` only affects editor sessions. It increments `editorChangeVersion` and sets `dirty = true`.

`editorChangeVersion` is internal to `fileSession`; App should not make decisions by directly modifying it.

## Save Flow

All save entry points should call a no-argument wrapper such as:

```ts
requestActiveSave()
```

Do not bind `saveActiveFile` directly to UI events, because event objects can be passed as the first argument by the UI framework.

`src/lib/save/saveWorkflow.ts` is the pure save outcome layer. App should use it for the save flow:

1. `beginSaveWorkflow({ session: fileSession, text: currentEditorText(), options, remoteChangeNotice })`
2. If the outcome is `knownConflict`, show `SaveConflictDialog` before calling the backend
3. Otherwise, send `prepared.request` to the backend
4. On success, call `resolveSaveSuccessWorkflow(fileSession, prepared.snapshot, result)`
5. On failure, call `resolveSaveFailureWorkflow(...)`
6. App maps the workflow outcome to status text or `SaveConflictDialog`

The ready branch captures:

- path
- current text
- expected metadata
- encoding
- line ending
- conflict policy
- editor change version

`prepareSaveWorkflow` remains the lower-level helper for creating a save snapshot and backend request. `beginSaveWorkflow` should be the App entry point because it also applies known remote-change notices before a backend save is attempted.

`resolveSaveSuccessWorkflow` returns one of:

- `saved`
- `overwritten`
- `localEditsRemain`
- `staleActiveFile`

`resolveSaveFailureWorkflow` returns one of:

- `conflict`
- `failed`

This prevents a late save result from clearing newer local edits or changing the wrong active file.

Non-conflict save failures may be remembered for Retry. The retry state must capture:

- path
- editor document version
- failure message

Retry is valid only while the active session is still the same editor document. It should save the current live Monaco text, not the stale text from the failed attempt. This lets the user keep editing after a transient network or SFTP failure and retry the latest local contents safely.

## Remote Change Checks

`src/lib/save/remoteChange.ts` owns the pure comparison logic for lightweight remote-change notices.

Manual checks call the backend `stat_path` command and compare the fresh metadata with the active editor session metadata. The comparison intentionally matches the backend save-conflict rule:

- size differences are conflicts
- mtime differences are conflicts only when the opened metadata had a known mtime

The check result is only a hint in the UI. It must not overwrite local text, clear dirty state, reload the file, or bypass `saveFile`. Saving still relies on the backend conflict guard as the final safety boundary.

If the active editor session already has a matching `changed` notice, a normal Save should show the same conflict choice before calling the backend. This avoids a save attempt that is already known to be unsafe. Scoped saves such as Retry, Reload-triggered save prompts, or explicit Overwrite should keep using their existing paths and still rely on backend conflict handling.

`src/lib/save/remoteChangeWorkflow.ts` owns the freshness rules for manual remote-change checks. A check request captures:

- connection id
- path
- metadata object
- editor document version
- generation

`src/App.svelte` should keep the actual `statPath` call, then apply success or failure only through:

- `resolveRemoteChangeCheckSuccess`
- `resolveRemoteChangeCheckFailure`

Late check results must be scoped to the same connection, path, editor document version, and metadata object they started with. If the user switches files, reloads, saves, renames the active file, or opens a large-file view while a check is in flight, App should ignore the stale result.

Opening, closing, or renaming the active file should call `invalidateRemoteChangeChecks` so an old `statPath` result cannot attach an unavailable or changed notice to the wrong file.

## Prompt Safety

Dirty prompts and save-conflict prompts must capture the file path at the time the prompt opens.

Before applying a prompt answer, check that the active path still matches the captured path. If it does not, cancel the action. Old prompts must not close, reload, overwrite, or rename a newer active file.

`src/lib/save/promptWorkflow.ts` owns the pure prompt state and answer decisions for dirty-file prompts, save-conflict prompts, and large-file open-mode prompts. It decides whether a prompt answer means cancel, stale, discard, reload, save, overwrite, editor open, or large-view open.

`src/App.svelte` still owns the browser/Tauri side of prompts: dialog visibility, Promise resolver lifecycle, status text, and side effects such as `reloadActiveFile` and `saveActiveFile`. Keeping the Promise resolver in App avoids moving UI lifetime code while making the stale-answer safety rules testable.

`src/lib/save/dirtyActionWorkflow.ts` owns dirty-file prompt outcome mapping. It builds on `promptWorkflow.ts` path-scoped prompt answers and maps them into App-executable actions:

- keep unsaved changes
- ignore stale answers
- discard local changes for the current action
- save with scoped save options
- reload the captured file path before rename

App should execute these outcomes instead of rebuilding expected-path save options or stale status text inline.

`src/lib/save/saveConflictWorkflow.ts` owns the save-conflict prompt outcome mapping. It builds on `promptWorkflow.ts` path-scoped prompt answers and maps them into App-executable actions:

- keep local changes
- ignore stale answers
- reload the captured file path
- overwrite with scoped save options

App should execute these outcomes instead of rebuilding overwrite options or stale status text inline.

## Large File View

Large file page and stream modes still use the active file session for path and metadata. When a large-file operation sees newer metadata, update the session through:

```ts
fileSession = updateFileSessionMetadata(fileSession, metadata);
```

Do not assign to `activeMetadata` directly.

Opening a large file view should use `openLargeFileSession`. This switches the active mode to `largeView`, clears editor dirty state, and keeps the editor document version unchanged.

`src/lib/large-file/largeFileViewModel.ts` owns pure UI state for `LargeFileViewer`: total pages, page labels, stream labels, and button enablement. App should keep the async SFTP reads, cache invalidation, stream polling, and prefetch scheduling, then pass raw large-file state into the view model. This keeps display rules testable without moving the riskier I/O flow.

`src/lib/large-file/largeFileCacheModel.ts` owns the pure cache state for large-file page windows, cache snapshots, foreground operation generations, auto-fill locks, and prefetch in-flight keys. `src/App.svelte` should keep the actual SFTP reads and timer scheduling, but cache mutation should go through this model so stale-generation and stale-snapshot rules remain testable.

`src/lib/large-file/largeFileLoadPlan.ts` owns the pure page-load plan: clamped page index, whole-page cache range, first-paint read range, and the background fill direction for top-first and tail-first page opens.

`src/lib/large-file/largeFilePageController.ts` owns foreground large-file page loading orchestration:

- beginning the page open request and cache operation
- choosing full-page cache hits before remote reads
- reading and validating initial byte ranges through injected I/O
- resolving open-file freshness for cache, remote, and failure results

`src/App.svelte` should still apply loaded windows to UI state, request scroll behavior, and schedule auto-fill or neighbor prefetch timers.

`src/lib/large-file/largeFileStreamController.ts` owns stream-specific freshness and read-range orchestration:

- checking whether a stream poll or reset still matches the active stream view
- planning the initial tail read when stream mode starts
- planning the next poll read or truncate response from the current offset
- reading exact stream ranges through injected I/O

`src/lib/large-file/largeFileStreamRunner.ts` owns async stream workflow around that controller:

- starting stream mode by statting the file and loading the first tail window
- polling metadata, returning idle/read/truncated/stale/failed outcomes
- resetting after truncation without doing work for stale stream generations
- suppressing failures from stale stream operations

`src/App.svelte` should still keep timer lifecycle, stream UI state application, status text, and follow/scroll behavior.

`src/lib/large-file/largeFileStreamModel.ts` owns the pure stream state for running/follow/polling, generation, metadata, offset, buffer chunks, dropped/skipped bytes, read-limit backlog planning, truncation reset, and conservative lossy encoding propagation.

`src/lib/large-file/LargeFileToolbar.svelte` renders the page and stream controls from that viewer state. `src/lib/large-file/LargeFileViewer.svelte` still owns page input sync, scroll application, and stream follow detection because those depend on the content viewport rather than pure toolbar display.

## File Session Registry

`src/lib/active-file/fileSessionRegistry.ts` owns the pure multi-session container model:

- `activeSessionId`
- `sessionOrder`
- `sessionsById`

The registry can create, reuse, activate, close, rename, and remove file sessions without touching Tauri, Monaco, dialogs, large-file cache state, or timers. It also provides a session-scoped save-success application path so a late save result can update only the session that issued the snapshot.

`src/App.svelte` renders a registry-backed tab bar from `sessionOrder` and keeps one derived active `FileSession` mirror for the editor, toolbar, status bar, save flow, and large-file viewer. Opening a file creates or activates a registry session. Clicking a tab activates that session. Closing a tab removes it from the registry and activates a neighbor.

Dirty editor text is preserved per editor session. Switching tabs and opening another file first sync the active dirty Monaco document into `editorLiveTextState`, then activate or create the requested session without forcing an immediate save/discard decision. Reopening a path that already has a dirty editor session must activate the existing session and keep its live text instead of replacing it with freshly read remote content. Choosing Don't Save routes through `discardFileSessionChanges`, clears that session's live text, and bumps `editorDocumentVersion` so Monaco reloads the clean baseline.

Actions that can remove sessions or close the connection still require dirty confirmation. Window close, disconnect, and connecting to another host walk every dirty session in registry order, activate the relevant tab, and ask the existing Save/Don't Save/Cancel prompt. Cancel stops the global action. Save writes only that session's live text and leaves newer local edits dirty if the session changed again before the save result returned.

## File Session Feedback

`src/lib/active-file/fileSessionFeedback.ts` owns session-scoped active-file feedback:

- remote-change notices from manual checks and save conflicts
- retry state for the most recent save failure

`src/App.svelte` still keeps active feedback mirrors named `remoteChangeNotice` and `lastSaveFailure`, because toolbar and save workflow code consume one active session at a time. Those mirrors should be updated only through the App feedback helpers around `fileSessionFeedback.ts`.

Opening, closing, renaming, or switching the active file should apply the transition feedback and clear stale session feedback for sessions that no longer exist in the registry. Saving successfully should clear the active session feedback. Non-conflict save failures should update only the active session retry state. Local edits should clear only an `unchanged` remote-change notice, preserving `changed` and `unavailable` notices until a safer action replaces them.

Cursor, selection, and scroll position are session-scoped inside the Monaco document model layer, using the same registry id as the editor live-text state.

The same rules should remain:

- tab UI reads derived state from the active session
- save snapshots are session-scoped
- retry and remote-change feedback are session-scoped
- prompt answers are path/session scoped
- stale save results cannot mutate a different active session
