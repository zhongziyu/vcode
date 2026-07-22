<script lang="ts">
  import { onMount } from "svelte";
  import * as monaco from "monaco-editor/editor/editor.main.js";
  import cssWorker from "monaco-editor/language/css/css.worker.js?worker";
  import editorWorker from "monaco-editor/editor/editor.worker.js?worker";
  import htmlWorker from "monaco-editor/language/html/html.worker.js?worker";
  import jsonWorker from "monaco-editor/language/json/json.worker.js?worker";
  import tsWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
  import {
    activateEditorDocument,
    createEditorDocumentModelState,
    editorDocumentKey,
    languageIdFromPath,
    rememberEditorDocumentViewState,
    retainEditorDocuments,
    retainedEditorDocumentKeys,
    type EditorDocumentModelState,
  } from "./editorDocumentModel";

  export let value = "";
  export let path = "";
  export let documentKey = "";
  export let documentKeys: string[] = [];
  export let documentVersion = 0;
  export let readOnly = false;
  export let placeholder = "";
  export let onChange: () => void = () => {};
  export let onSave: () => void | Promise<unknown> = () => {};

  type MonacoDocument = {
    model: monaco.editor.ITextModel;
    path: string;
    documentVersion: number;
  };

  let container: HTMLDivElement;
  let editor: monaco.editor.IStandaloneCodeEditor | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let applyingExternalValue = false;
  let activeModelKey = "";
  let documentModelState: EditorDocumentModelState<monaco.editor.ICodeEditorViewState> =
    createEditorDocumentModelState();
  const documents = new Map<string, MonacoDocument>();

  const monacoEnvironment = globalThis as typeof globalThis & {
    MonacoEnvironment?: monaco.Environment;
  };

  monacoEnvironment.MonacoEnvironment = {
    getWorker(_workerId: string, label: string) {
      switch (label) {
        case "css":
        case "scss":
        case "less":
          return new cssWorker();
        case "html":
        case "handlebars":
        case "razor":
          return new htmlWorker();
        case "json":
          return new jsonWorker();
        case "javascript":
        case "typescript":
          return new tsWorker();
        default:
          return new editorWorker();
      }
    },
  };

  monaco.editor.defineTheme("vcode-monaco-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "6A9955", fontStyle: "italic" },
      { token: "keyword", foreground: "569CD6" },
      { token: "number", foreground: "B5CEA8" },
      { token: "string", foreground: "CE9178" },
      { token: "type", foreground: "4EC9B0" },
      { token: "identifier", foreground: "D4D4D4" },
    ],
    colors: {
      "editor.background": "#1e1e1e",
      "editor.foreground": "#d4d4d4",
      "editor.lineHighlightBackground": "#2a2d2e",
      "editor.selectionBackground": "#0078d4",
      "editor.inactiveSelectionBackground": "#264f78",
      "editorCursor.foreground": "#d4d4d4",
      "editorLineNumber.foreground": "#858585",
      "editorLineNumber.activeForeground": "#c6c6c6",
      "editorGutter.background": "#1e1e1e",
      "editorIndentGuide.background1": "#404040",
      "editorIndentGuide.activeBackground1": "#707070",
      "scrollbarSlider.background": "#79797966",
      "scrollbarSlider.hoverBackground": "#646464b3",
      "scrollbarSlider.activeBackground": "#bfbfbf66",
    },
  });

  onMount(() => {
    const initialDocument = getOrCreateDocument(value, path, documentKey, documentVersion);
    activeModelKey = initialDocument.key;
    editor = monaco.editor.create(container, {
      model: initialDocument.document.model,
      theme: "vcode-monaco-dark",
      readOnly,
      automaticLayout: false,
      fontFamily: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace',
      fontSize: 13,
      lineHeight: 20,
      disableLayerHinting: true,
      experimentalGpuAcceleration: "off",
      minimap: {
        enabled: true,
        side: "right",
        size: "proportional",
        showSlider: "mouseover",
        renderCharacters: false,
        maxColumn: 120,
        scale: 1,
      },
      scrollBeyondLastLine: false,
      smoothScrolling: false,
      renderLineHighlight: "line",
      renderWhitespace: "selection",
      contextmenu: true,
      mouseWheelZoom: true,
      bracketPairColorization: { enabled: true },
      guides: {
        bracketPairs: true,
        indentation: true,
      },
      find: {
        addExtraSpaceOnTop: false,
        autoFindInSelection: "never",
        seedSearchStringFromSelection: "always",
      },
      overviewRulerLanes: 2,
      fixedOverflowWidgets: true,
      wordWrap: "off",
      scrollbar: {
        alwaysConsumeMouseWheel: false,
        horizontal: "visible",
        vertical: "visible",
      },
    });

    const changeDisposable = editor.onDidChangeModelContent(() => {
      if (applyingExternalValue) {
        return;
      }

      onChange();
    });

    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
      () => {
        void onSave();
      },
    );
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyF, () => {
      void editor?.getAction("actions.find")?.run();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyH, () => {
      void editor?.getAction("editor.action.startFindReplaceAction")?.run();
    });

    resizeObserver = new ResizeObserver(() => {
      editor?.layout();
    });
    resizeObserver.observe(container);

    restoreViewState();

    return () => {
      rememberViewState();
      changeDisposable.dispose();
      resizeObserver?.disconnect();
      resizeObserver = null;
      editor?.dispose();
      disposeAllDocuments();
      editor = null;
    };
  });

  $: if (editor) {
    activateDocument(value, path, documentKey, documentVersion);
  }

  $: if (editor) {
    editor.updateOptions({ readOnly });
  }

  $: if (editor) {
    retainDocumentsForOpenSessions();
  }

  $: if (editor && path) {
    queueMicrotask(() => {
      editor?.layout();
    });
  }

  export function getText() {
    return editor?.getValue() ?? value;
  }

  function activateDocument(
    nextValue: string,
    nextPath: string,
    nextDocumentKey: string,
    nextDocumentVersion: number,
  ) {
    const previousKey = activeModelKey;
    const result = activateEditorDocument(documentModelState, {
      documentKey: nextDocumentKey,
      path: nextPath,
      documentVersion: nextDocumentVersion,
    });
    const nextDocument = getOrCreateDocument(
      nextValue,
      nextPath,
      nextDocumentKey,
      nextDocumentVersion,
    );

    documentModelState = result.state;

    if (result.switched && editor) {
      documentModelState = rememberEditorDocumentViewState(
        documentModelState,
        previousKey,
        editor.saveViewState(),
      );
    }

    if (result.pathChanged) {
      nextDocument.document.path = nextPath;
      monaco.editor.setModelLanguage(
        nextDocument.document.model,
        languageIdFromPath(nextPath),
      );
    }

    const activeVersionViewState = result.versionChanged
      && editor?.getModel() === nextDocument.document.model
      ? editor.saveViewState()
      : null;

    if (result.versionChanged) {
      setDocumentValue(nextDocument.document, nextValue, nextDocumentVersion);
    }

    if (activeVersionViewState) {
      documentModelState = rememberEditorDocumentViewState(
        documentModelState,
        result.key,
        activeVersionViewState,
      );
      editor?.restoreViewState(activeVersionViewState);
    }

    if (editor && editor.getModel() !== nextDocument.document.model) {
      activeModelKey = result.key;
      editor.setModel(nextDocument.document.model);
      restoreViewState();
    } else {
      activeModelKey = result.key;
    }
  }

  function rememberViewState() {
    if (!editor || !activeModelKey) {
      return;
    }

    documentModelState = rememberEditorDocumentViewState(
      documentModelState,
      activeModelKey,
      editor.saveViewState(),
    );
  }

  function restoreViewState() {
    if (!editor || !activeModelKey) {
      return;
    }

    const document = documentModelState.documentsByKey[activeModelKey];
    if (document?.viewState) {
      editor.restoreViewState(document.viewState);
      return;
    }

    editor.setPosition({ lineNumber: 1, column: 1 });
    editor.setScrollTop(0);
    editor.setScrollLeft(0);
  }

  function getOrCreateDocument(
    nextValue: string,
    nextPath: string,
    nextDocumentKey: string,
    nextDocumentVersion: number,
  ) {
    const key = editorDocumentKey(nextDocumentKey, nextPath);
    const existing = documents.get(key);
    if (existing) {
      return {
        key,
        document: existing,
      };
    }

    const nextDocument: MonacoDocument = {
      model: monaco.editor.createModel(nextValue, languageIdFromPath(nextPath)),
      path: nextPath,
      documentVersion: nextDocumentVersion,
    };
    documents.set(key, nextDocument);

    return {
      key,
      document: nextDocument,
    };
  }

  function setDocumentValue(
    document: MonacoDocument,
    nextValue: string,
    nextDocumentVersion: number,
  ) {
    if (document.model.getValue() === nextValue) {
      document.documentVersion = nextDocumentVersion;
      return;
    }

    applyingExternalValue = true;
    try {
      document.model.setValue(nextValue);
      document.documentVersion = nextDocumentVersion;
    } finally {
      applyingExternalValue = false;
    }
  }

  function retainDocumentsForOpenSessions() {
    const currentKey = editorDocumentKey(documentKey, path);
    const retainedKeys = retainedEditorDocumentKeys(documentKeys, currentKey);

    for (const [key, document] of documents) {
      if (retainedKeys.has(key)) {
        continue;
      }

      document.model.dispose();
      documents.delete(key);
    }

    documentModelState = retainEditorDocuments(documentModelState, retainedKeys);
  }

  function disposeAllDocuments() {
    for (const document of documents.values()) {
      document.model.dispose();
    }

    documents.clear();
  }
</script>

<div class="editor-host" class:empty-editor={!path}>
  <div class="monaco-host" bind:this={container}></div>
  {#if placeholder && !path}
    <div class="editor-placeholder">{placeholder}</div>
  {/if}
</div>

<style>
  .editor-host {
    position: relative;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: #1e1e1e;
  }

  .monaco-host {
    position: absolute;
    inset: 0;
    min-width: 0;
    min-height: 0;
  }

  .empty-editor .monaco-host {
    visibility: hidden;
    pointer-events: none;
  }

  .editor-placeholder {
    position: absolute;
    top: 12px;
    left: 58px;
    pointer-events: none;
    color: #858585;
    font-family: "JetBrains Mono", "SFMono-Regular", Consolas, monospace;
    font-size: 13px;
  }
</style>
