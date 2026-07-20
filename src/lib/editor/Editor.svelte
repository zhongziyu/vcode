<script lang="ts">
  import { onMount } from "svelte";
  import { basicSetup, EditorView } from "codemirror";
  import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
  import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
  import {
    keymap,
    placeholder as placeholderExtension,
    ViewPlugin,
    type ViewUpdate,
  } from "@codemirror/view";
  import { tags } from "@lezer/highlight";

  export let value = "";
  export let path = "";
  export let documentKey = "";
  export let documentVersion = 0;
  export let readOnly = false;
  export let placeholder = "";
  export let onChange: () => void = () => {};
  export let onSave: () => void | Promise<unknown> = () => {};

  let container: HTMLDivElement;
  let view: EditorView | null = null;
  let applyingExternalValue = false;
  let loadedDocumentKey = "";
  let loadedPath = "";
  let loadedDocumentVersion = 0;
  let languageRequestId = 0;

  const readOnlyCompartment = new Compartment();
  const placeholderCompartment = new Compartment();
  const languageCompartment = new Compartment();

  const vcodeTheme = EditorView.theme(
    {
      "&": {
        height: "100%",
        backgroundColor: "#1e1e1e",
        color: "#d4d4d4",
        fontSize: "13px",
      },
      ".cm-scroller": {
        overflow: "auto",
        backgroundColor: "#1e1e1e",
        fontFamily: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace',
        lineHeight: "1.55",
      },
      ".cm-content": {
        minHeight: "100%",
        minWidth: "100%",
        width: "max-content",
        padding: "12px 0",
        caretColor: "#d4d4d4",
        whiteSpace: "pre",
      },
      ".cm-line": {
        padding: "0 16px",
      },
      ".cm-gutters": {
        backgroundColor: "#1e1e1e",
        borderRight: "1px solid #3c3c3c",
        color: "#858585",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "#2a2d2e",
        color: "#c6c6c6",
      },
      ".cm-activeLine": {
        backgroundColor: "transparent",
        boxShadow: "inset 0 0 0 1px #2a2a2a",
      },
      "&.cm-selection-active .cm-activeLine": {
        boxShadow: "none",
      },
      ".cm-placeholder": {
        color: "#858585",
      },
      ".cm-cursor": {
        borderLeftColor: "#d4d4d4",
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
        backgroundColor: "#0078d4 !important",
      },
      ".cm-content ::selection": {
        backgroundColor: "#0078d4",
      },
      ".cm-matchingBracket": {
        backgroundColor: "#3a3d41",
        outline: "1px solid #858585",
      },
      ".cm-nonmatchingBracket": {
        backgroundColor: "#5a1d1d",
        outline: "1px solid #f44747",
      },
      ".cm-tooltip": {
        border: "1px solid #454545",
        backgroundColor: "#252526",
        color: "#d4d4d4",
      },
      "&.cm-focused": {
        outline: "none",
      },
    },
    { dark: true },
  );

  const vcodeHighlightStyle = HighlightStyle.define([
    { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword, tags.moduleKeyword], color: "#569cd6" },
    { tag: [tags.atom, tags.bool, tags.null], color: "#569cd6" },
    { tag: [tags.number, tags.integer, tags.float], color: "#b5cea8" },
    { tag: [tags.string, tags.special(tags.string), tags.character], color: "#ce9178" },
    { tag: [tags.regexp, tags.escape], color: "#d7ba7d" },
    { tag: [tags.comment, tags.quote], color: "#6a9955", fontStyle: "italic" },
    { tag: [tags.variableName, tags.self, tags.local(tags.variableName)], color: "#d4d4d4" },
    { tag: [tags.definition(tags.variableName), tags.function(tags.variableName)], color: "#dcdcaa" },
    { tag: [tags.propertyName, tags.function(tags.propertyName)], color: "#9cdcfe" },
    { tag: [tags.attributeName, tags.attributeValue], color: "#9cdcfe" },
    { tag: [tags.className, tags.typeName, tags.namespace], color: "#4ec9b0" },
    { tag: [tags.tagName, tags.heading, tags.strong], color: "#569cd6" },
    { tag: [tags.link, tags.url, tags.labelName], color: "#4fc1ff" },
    { tag: [tags.operator, tags.compareOperator, tags.logicOperator, tags.arithmeticOperator], color: "#d4d4d4" },
    { tag: [tags.punctuation, tags.separator, tags.bracket], color: "#d4d4d4" },
    { tag: [tags.meta, tags.annotation, tags.modifier, tags.processingInstruction], color: "#c586c0" },
    { tag: tags.invalid, color: "#f44747", textDecoration: "underline" },
  ]);

  const selectionClassPlugin = ViewPlugin.fromClass(
    class {
      constructor(nextView: EditorView) {
        updateSelectionClass(nextView);
      }

      update(update: ViewUpdate) {
        if (update.selectionSet || update.docChanged) {
          updateSelectionClass(update.view);
        }
      }
    },
  );

  onMount(() => {
    view = new EditorView({
      parent: container,
      state: EditorState.create({
        doc: value,
        extensions: editorExtensions(),
      }),
    });
    loadedDocumentKey = documentKey;
    loadedPath = path;
    loadedDocumentVersion = documentVersion;
    configureLanguage(path);

    return () => {
      view?.destroy();
      view = null;
    };
  });

  $: if (
    view &&
    (
      documentKey !== loadedDocumentKey ||
      path !== loadedPath ||
      documentVersion !== loadedDocumentVersion
    )
  ) {
    loadedDocumentKey = documentKey;
    loadedPath = path;
    loadedDocumentVersion = documentVersion;
    applyingExternalValue = true;
    view.setState(
      EditorState.create({
        doc: value,
        extensions: editorExtensions(),
      }),
    );
    applyingExternalValue = false;
    configureLanguage(path);
  }

  $: if (view) {
    view.dispatch({
      effects: readOnlyCompartment.reconfigure(readOnlyExtensions(readOnly)),
    });
  }

  $: if (view) {
    view.dispatch({
      effects: placeholderCompartment.reconfigure(placeholderExtension(placeholder)),
    });
  }

  function editableExtensions(nextReadOnly: boolean): Extension {
    return readOnlyCompartment.of(readOnlyExtensions(nextReadOnly));
  }

  function readOnlyExtensions(nextReadOnly: boolean): Extension[] {
    return [EditorState.readOnly.of(nextReadOnly), EditorView.editable.of(!nextReadOnly)];
  }

  function updateSelectionClass(nextView: EditorView) {
    const hasSelection = nextView.state.selection.ranges.some((range) => !range.empty);
    nextView.dom.classList.toggle("cm-selection-active", hasSelection);
  }

  function editorExtensions(): Extension[] {
    return [
      basicSetup,
      vcodeTheme,
      syntaxHighlighting(vcodeHighlightStyle),
      selectionClassPlugin,
      editableExtensions(readOnly),
      placeholderCompartment.of(placeholderExtension(placeholder)),
      languageCompartment.of([]),
      Prec.highest(
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              void onSave();
              return true;
            },
          },
        ]),
      ),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || applyingExternalValue) {
          return;
        }

        onChange();
      }),
    ];
  }

  export function getText() {
    return view?.state.doc.toString() ?? value;
  }

  function configureLanguage(nextPath: string) {
    const requestId = ++languageRequestId;

    void languageExtension(nextPath).then((extension) => {
      if (!view || requestId !== languageRequestId) {
        return;
      }

      view.dispatch({
        effects: languageCompartment.reconfigure(extension),
      });
    });
  }

  async function languageExtension(nextPath: string): Promise<Extension> {
    const extension = nextPath.toLowerCase().split(".").pop() ?? "";

    switch (extension) {
      case "py":
      case "pyw":
      case "ipy":
        return (await import("@codemirror/lang-python")).python();
      case "js":
      case "mjs":
      case "cjs":
        return (await import("@codemirror/lang-javascript")).javascript();
      case "jsx":
        return (await import("@codemirror/lang-javascript")).javascript({ jsx: true });
      case "ts":
      case "mts":
      case "cts":
        return (await import("@codemirror/lang-javascript")).javascript({ typescript: true });
      case "tsx":
        return (await import("@codemirror/lang-javascript")).javascript({
          typescript: true,
          jsx: true,
        });
      case "json":
      case "jsonl":
        return (await import("@codemirror/lang-json")).json();
      case "yaml":
      case "yml":
        return (await import("@codemirror/lang-yaml")).yaml();
      case "sh":
      case "bash":
      case "zsh": {
        const { shell } = await import("@codemirror/legacy-modes/mode/shell");
        return StreamLanguage.define(shell);
      }
      case "html":
      case "htm":
      case "svelte":
        return (await import("@codemirror/lang-html")).html();
      case "css":
        return (await import("@codemirror/lang-css")).css();
      case "md":
      case "markdown":
        return (await import("@codemirror/lang-markdown")).markdown();
      case "rs":
        return (await import("@codemirror/lang-rust")).rust();
      default:
        return [];
    }
  }
</script>

<div class="editor-host" bind:this={container}></div>

<style>
  .editor-host {
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
</style>
