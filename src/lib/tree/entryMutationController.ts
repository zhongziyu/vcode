import type { RemoteEntry } from "../api/api";
import type { EditorFileLoadResult } from "../open-file/fileOpenController";
import { parentRemotePath } from "../shared/remotePath";
import {
  validateCreateEntryName,
  validateRenameEntryName,
} from "./createEntryModel";
import type { CreateEntryKind } from "./fileTreeTypes";
import type {
  FileMutationKind,
  FileMutationOperationToken,
} from "./fileMutationOperation";

export type CreateEntryPromptState = {
  kind: CreateEntryKind;
  parentPath: string;
  error: string;
};

export type RenameEntryPromptState = {
  target: RemoteEntry;
  error: string;
};

export type EntryMutationState = {
  createPrompt: CreateEntryPromptState | null;
  renamePrompt: RenameEntryPromptState | null;
};

export type EntryMutationContext = {
  connectionId: string;
  currentPath: string;
  entries: RemoteEntry[];
  busy: boolean;
};

export type EntryMutationControllerOptions = {
  getState: () => EntryMutationState;
  setState: (state: EntryMutationState) => void;
  getContext: () => EntryMutationContext;
  resolveDirtyBeforeRename: (entry: RemoteEntry) => Promise<boolean>;
  startOperation: (
    kind: Extract<FileMutationKind, "creatingEntry" | "renamingEntry">,
    label: string,
  ) => FileMutationOperationToken | null;
  finishOperation: (token: FileMutationOperationToken | null) => boolean;
  createFile: (
    connectionId: string,
    parent: string,
    name: string,
  ) => Promise<RemoteEntry>;
  createDir: (
    connectionId: string,
    parent: string,
    name: string,
  ) => Promise<RemoteEntry>;
  renameEntry: (
    connectionId: string,
    path: string,
    newName: string,
  ) => Promise<RemoteEntry>;
  refreshAfterCreate: (parentPath: string) => Promise<void>;
  refreshAfterRename: (oldPath: string) => Promise<void>;
  openCreatedFile: (path: string) => Promise<EditorFileLoadResult>;
  applyRenamedPath: (oldPath: string, renamed: RemoteEntry) => void;
  setStatus: (message: string) => void;
  errorMessage: (error: unknown) => string;
};

export function createEntryMutationState(): EntryMutationState {
  return {
    createPrompt: null,
    renamePrompt: null,
  };
}

export function createEntryMutationController(
  options: EntryMutationControllerOptions,
) {
  let lifecycleGeneration = 0;
  let renameOpenGeneration = 0;

  function getState() {
    return options.getState();
  }

  function setState(state: EntryMutationState) {
    options.setState(state);
  }

  function getContext() {
    return options.getContext();
  }

  function openCreatePrompt(
    kind: CreateEntryKind,
    parentPath = getContext().currentPath,
  ) {
    const context = getContext();
    if (!context.connectionId || context.busy) {
      return false;
    }

    lifecycleGeneration += 1;
    renameOpenGeneration += 1;
    setState({
      createPrompt: {
        kind,
        parentPath: parentPath || context.currentPath || ".",
        error: "",
      },
      renamePrompt: null,
    });
    return true;
  }

  function closeCreatePrompt() {
    if (getContext().busy || !getState().createPrompt) {
      return false;
    }

    lifecycleGeneration += 1;
    renameOpenGeneration += 1;
    setState({ ...getState(), createPrompt: null });
    return true;
  }

  async function submitCreate(name: string) {
    const context = getContext();
    const prompt = getState().createPrompt;
    if (!context.connectionId || !prompt || context.busy) {
      return false;
    }

    const nameError = validateCreateEntryName({
      name,
      existingEntries: prompt.parentPath === context.currentPath
        ? context.entries
        : [],
    });
    if (nameError) {
      setCreateError(nameError);
      return false;
    }

    const generation = lifecycleGeneration;
    const connectionId = context.connectionId;
    const operation = options.startOperation(
      "creatingEntry",
      `creating ${entryKindLabel(prompt.kind)} ${name}`,
    );
    if (!operation) {
      return false;
    }

    setCreateError("");
    options.setStatus(`Creating ${entryKindLabel(prompt.kind)} ${name}`);

    try {
      let entry: RemoteEntry;
      try {
        entry = prompt.kind === "file"
          ? await options.createFile(connectionId, prompt.parentPath, name)
          : await options.createDir(connectionId, prompt.parentPath, name);
      } catch (error) {
        if (isCurrentCreate(generation, connectionId, prompt)) {
          const message = options.errorMessage(error);
          setCreateError(message);
          options.setStatus(message);
        }
        return false;
      }

      if (!isCurrentCreate(generation, connectionId, prompt)) {
        return false;
      }

      setState({ ...getState(), createPrompt: null });
      let followUpError = "";
      try {
        await options.refreshAfterCreate(prompt.parentPath);
      } catch (error) {
        if (isCurrentLifecycle(generation, connectionId)) {
          followUpError = `refresh failed: ${options.errorMessage(error)}`;
        }
      }

      if (prompt.kind === "file" && isCurrentLifecycle(generation, connectionId)) {
        try {
          const openResult = await options.openCreatedFile(entry.path);
          if (
            openResult.kind === "failed" &&
            isCurrentLifecycle(generation, connectionId) &&
            !followUpError
          ) {
            followUpError = `open failed: ${openResult.message}`;
          }
        } catch (error) {
          if (isCurrentLifecycle(generation, connectionId) && !followUpError) {
            followUpError = `open failed: ${options.errorMessage(error)}`;
          }
        }
      }

      if (isCurrentLifecycle(generation, connectionId)) {
        options.setStatus(
          followUpError
            ? `Created ${entry.name}; ${followUpError}`
            : `Created ${entry.name}`,
        );
      }
      return true;
    } finally {
      options.finishOperation(operation);
    }
  }

  async function openRenamePrompt(entry: RemoteEntry) {
    const context = getContext();
    if (!context.connectionId || context.busy) {
      return false;
    }

    const requestGeneration = renameOpenGeneration + 1;
    renameOpenGeneration = requestGeneration;
    if (!(await options.resolveDirtyBeforeRename(entry))) {
      return false;
    }

    const latestContext = getContext();
    if (
      renameOpenGeneration !== requestGeneration ||
      latestContext.connectionId !== context.connectionId ||
      latestContext.busy
    ) {
      return false;
    }

    lifecycleGeneration += 1;
    setState({
      createPrompt: null,
      renamePrompt: { target: entry, error: "" },
    });
    return true;
  }

  function closeRenamePrompt() {
    if (getContext().busy || !getState().renamePrompt) {
      return false;
    }

    lifecycleGeneration += 1;
    renameOpenGeneration += 1;
    setState({ ...getState(), renamePrompt: null });
    return true;
  }

  async function submitRename(newName: string) {
    const context = getContext();
    const prompt = getState().renamePrompt;
    if (!context.connectionId || !prompt || context.busy) {
      return false;
    }

    const target = prompt.target;
    const targetParent = parentRemotePath(target.path);
    const nameError = validateRenameEntryName({
      name: newName,
      targetEntry: target,
      existingEntries: targetParent === context.currentPath
        ? context.entries
        : [],
    });
    if (nameError) {
      setRenameError(nameError);
      return false;
    }

    const generation = lifecycleGeneration;
    const connectionId = context.connectionId;
    if (!(await options.resolveDirtyBeforeRename(target))) {
      return false;
    }
    if (!isCurrentRename(generation, connectionId, prompt) || getContext().busy) {
      return false;
    }

    const operation = options.startOperation(
      "renamingEntry",
      `renaming ${target.name}`,
    );
    if (!operation) {
      return false;
    }

    setRenameError("");
    options.setStatus(`Renaming ${target.name}`);

    try {
      let renamed: RemoteEntry;
      try {
        renamed = await options.renameEntry(
          connectionId,
          target.path,
          newName,
        );
      } catch (error) {
        if (isCurrentRename(generation, connectionId, prompt)) {
          const message = options.errorMessage(error);
          setRenameError(message);
          options.setStatus(message);
        }
        return false;
      }

      if (!isCurrentRename(generation, connectionId, prompt)) {
        return false;
      }

      setState({ ...getState(), renamePrompt: null });
      let followUpError = "";
      try {
        options.applyRenamedPath(target.path, renamed);
      } catch (error) {
        followUpError = `local update failed: ${options.errorMessage(error)}`;
      }
      try {
        await options.refreshAfterRename(target.path);
      } catch (error) {
        if (isCurrentLifecycle(generation, connectionId) && !followUpError) {
          followUpError = `refresh failed: ${options.errorMessage(error)}`;
        }
      }

      if (isCurrentLifecycle(generation, connectionId)) {
        options.setStatus(
          followUpError
            ? `Renamed ${target.name} to ${renamed.name}; ${followUpError}`
            : `Renamed ${target.name} to ${renamed.name}`,
        );
      }
      return true;
    } finally {
      options.finishOperation(operation);
    }
  }

  function setCreateError(error: string) {
    const current = getState();
    if (current.createPrompt) {
      setState({
        ...current,
        createPrompt: { ...current.createPrompt, error },
      });
    }
  }

  function setRenameError(error: string) {
    const current = getState();
    if (current.renamePrompt) {
      setState({
        ...current,
        renamePrompt: { ...current.renamePrompt, error },
      });
    }
  }

  function isCurrentCreate(
    generation: number,
    connectionId: string,
    prompt: CreateEntryPromptState,
  ) {
    const current = getState().createPrompt;
    return (
      isCurrentLifecycle(generation, connectionId) &&
      current?.kind === prompt.kind &&
      current.parentPath === prompt.parentPath
    );
  }

  function isCurrentRename(
    generation: number,
    connectionId: string,
    prompt: RenameEntryPromptState,
  ) {
    return (
      isCurrentLifecycle(generation, connectionId) &&
      getState().renamePrompt?.target.path === prompt.target.path
    );
  }

  function isCurrentLifecycle(generation: number, connectionId: string) {
    return (
      lifecycleGeneration === generation &&
      getContext().connectionId === connectionId
    );
  }

  function reset() {
    lifecycleGeneration += 1;
    renameOpenGeneration += 1;
    setState(createEntryMutationState());
  }

  return {
    openCreatePrompt,
    closeCreatePrompt,
    submitCreate,
    openRenamePrompt,
    closeRenamePrompt,
    submitRename,
    reset,
  };
}

function entryKindLabel(kind: CreateEntryKind) {
  return kind === "file" ? "file" : "directory";
}
