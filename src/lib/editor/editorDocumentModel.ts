export type EditorDocumentDescriptor = {
  documentKey: string;
  path: string;
  documentVersion: number;
};

export type EditorDocumentRecord<TViewState = unknown> = {
  path: string;
  documentVersion: number;
  viewState: TViewState | null;
};

export type EditorDocumentModelState<TViewState = unknown> = {
  activeKey: string;
  documentsByKey: Record<string, EditorDocumentRecord<TViewState>>;
};

export function createEditorDocumentModelState<TViewState = unknown>(): EditorDocumentModelState<TViewState> {
  return {
    activeKey: "",
    documentsByKey: {},
  };
}

export function editorDocumentKey(documentKey: string, path: string) {
  return documentKey || path || "empty";
}

export function languageIdFromPath(path: string) {
  const extension = path.toLowerCase().split(".").pop() ?? "";

  switch (extension) {
    case "py":
    case "pyw":
    case "ipy":
      return "python";
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return "javascript";
    case "ts":
    case "mts":
    case "cts":
    case "tsx":
      return "typescript";
    case "json":
    case "jsonl":
      return "json";
    case "yaml":
    case "yml":
      return "yaml";
    case "sh":
    case "bash":
    case "zsh":
      return "shell";
    case "html":
    case "htm":
    case "svelte":
      return "html";
    case "css":
      return "css";
    case "md":
    case "markdown":
      return "markdown";
    case "rs":
      return "rust";
    default:
      return "plaintext";
  }
}

export type ActivateEditorDocumentResult<TViewState = unknown> = {
  state: EditorDocumentModelState<TViewState>;
  key: string;
  created: boolean;
  switched: boolean;
  pathChanged: boolean;
  versionChanged: boolean;
};

export function activateEditorDocument<TViewState = unknown>(
  state: EditorDocumentModelState<TViewState>,
  descriptor: EditorDocumentDescriptor,
): ActivateEditorDocumentResult<TViewState> {
  const key = editorDocumentKey(descriptor.documentKey, descriptor.path);
  const existing = state.documentsByKey[key];
  const created = !existing;
  const pathChanged = Boolean(existing && existing.path !== descriptor.path);
  const versionChanged = Boolean(
    existing && existing.documentVersion !== descriptor.documentVersion,
  );
  const nextRecord: EditorDocumentRecord<TViewState> = {
    path: descriptor.path,
    documentVersion: descriptor.documentVersion,
    viewState: existing?.viewState ?? null,
  };

  return {
    state: {
      activeKey: key,
      documentsByKey: {
        ...state.documentsByKey,
        [key]: nextRecord,
      },
    },
    key,
    created,
    switched: state.activeKey !== key,
    pathChanged,
    versionChanged,
  };
}

export function rememberEditorDocumentViewState<TViewState>(
  state: EditorDocumentModelState<TViewState>,
  key: string,
  viewState: TViewState | null,
): EditorDocumentModelState<TViewState> {
  const document = state.documentsByKey[key];
  if (!key || !document || document.viewState === viewState) {
    return state;
  }

  return {
    ...state,
    documentsByKey: {
      ...state.documentsByKey,
      [key]: {
        ...document,
        viewState,
      },
    },
  };
}

export function retainedEditorDocumentKeys(
  openDocumentKeys: string[],
  activeKey: string,
) {
  const retainedKeys = new Set(openDocumentKeys.filter(Boolean));

  if (activeKey) {
    retainedKeys.add(activeKey);
  }

  if (retainedKeys.size === 0) {
    retainedKeys.add("empty");
  }

  return retainedKeys;
}

export function retainEditorDocuments<TViewState>(
  state: EditorDocumentModelState<TViewState>,
  retainedKeys: Set<string>,
): EditorDocumentModelState<TViewState> {
  const documentsByKey: Record<string, EditorDocumentRecord<TViewState>> = {};
  let changed = false;
  const activeKeyChanged = Boolean(state.activeKey && !retainedKeys.has(state.activeKey));

  for (const [key, document] of Object.entries(state.documentsByKey)) {
    if (retainedKeys.has(key)) {
      documentsByKey[key] = document;
    } else {
      changed = true;
    }
  }

  if (!changed && !activeKeyChanged) {
    return state;
  }

  return {
    activeKey: retainedKeys.has(state.activeKey) ? state.activeKey : "",
    documentsByKey,
  };
}
