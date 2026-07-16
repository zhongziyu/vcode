<script lang="ts">
  import { onMount } from "svelte";
  import { basicSetup, EditorView } from "codemirror";
  import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
  import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
  import { keymap, placeholder as placeholderExtension } from "@codemirror/view";
  import { tags } from "@lezer/highlight";

  export let value = "";
  export let path = "";
  export let readOnly = false;
  export let placeholder = "";
  export let onChange: () => void = () => {};
  export let onSave: () => void | Promise<unknown> = () => {};

  let container: HTMLDivElement;
  let view: EditorView | null = null;
  let applyingExternalValue = false;
  let loadedPath = "";
  let languageRequestId = 0;

  const readOnlyCompartment = new Compartment();
  const placeholderCompartment = new Compartment();
  const languageCompartment = new Compartment();

  const vcodeTheme = EditorView.theme(
    {
      "&": {
        height: "100%",
        backgroundColor: "#0d1117",
        color: "#e6edf3",
        fontSize: "13px",
      },
      ".cm-scroller": {
        overflow: "auto",
        backgroundColor: "#0d1117",
        fontFamily: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace',
        lineHeight: "1.55",
      },
      ".cm-content": {
        minHeight: "100%",
        minWidth: "100%",
        width: "max-content",
        padding: "12px 0",
        caretColor: "#f0f6fc",
        whiteSpace: "pre",
      },
      ".cm-line": {
        padding: "0 16px",
      },
      ".cm-gutters": {
        backgroundColor: "#090d12",
        borderRight: "1px solid #30363d",
        color: "#7d8590",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "#161b22",
        color: "#c9d1d9",
      },
      ".cm-activeLine": {
        backgroundColor: "#111820",
      },
      ".cm-placeholder": {
        color: "#7d8590",
      },
      ".cm-cursor": {
        borderLeftColor: "#f0f6fc",
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection": {
        backgroundColor: "#264f78",
      },
      ".cm-matchingBracket": {
        backgroundColor: "#1f6feb33",
        outline: "1px solid #388bfd",
      },
      ".cm-nonmatchingBracket": {
        backgroundColor: "#da363333",
        outline: "1px solid #f85149",
      },
      ".cm-tooltip": {
        border: "1px solid #30363d",
        backgroundColor: "#161b22",
        color: "#e6edf3",
      },
      "&.cm-focused": {
        outline: "none",
      },
    },
    { dark: true },
  );

  const vcodeHighlightStyle = HighlightStyle.define([
    { tag: [tags.keyword, tags.operatorKeyword], color: "#ff7b72" },
    { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: "#79c0ff" },
    { tag: [tags.number, tags.integer, tags.float], color: "#a5d6ff" },
    { tag: [tags.string, tags.regexp, tags.special(tags.string)], color: "#a5d6ff" },
    { tag: [tags.comment, tags.quote], color: "#8b949e", fontStyle: "italic" },
    { tag: [tags.variableName, tags.self, tags.propertyName, tags.attributeName], color: "#e6edf3" },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#d2a8ff" },
    { tag: [tags.definition(tags.name), tags.className, tags.typeName], color: "#ffa657" },
    { tag: [tags.tagName, tags.heading], color: "#7ee787" },
    { tag: [tags.link, tags.url], color: "#a5d6ff", textDecoration: "underline" },
    { tag: [tags.operator, tags.punctuation, tags.separator], color: "#c9d1d9" },
    { tag: [tags.meta, tags.annotation, tags.modifier], color: "#79c0ff" },
    { tag: tags.invalid, color: "#ffa198", textDecoration: "underline" },
  ]);

  onMount(() => {
    view = new EditorView({
      parent: container,
      state: EditorState.create({
        doc: value,
        extensions: editorExtensions(),
      }),
    });
    loadedPath = path;
    configureLanguage(path);

    return () => {
      view?.destroy();
      view = null;
    };
  });

  $: if (view && path !== loadedPath) {
    loadedPath = path;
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

  $: if (view && value !== view.state.doc.toString()) {
    applyingExternalValue = true;
    view.dispatch({
      changes: {
        from: 0,
        to: view.state.doc.length,
        insert: value,
      },
    });
    applyingExternalValue = false;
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

  function editorExtensions(): Extension[] {
    return [
      basicSetup,
      vcodeTheme,
      syntaxHighlighting(vcodeHighlightStyle, { fallback: true }),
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

        value = update.state.doc.toString();
        onChange();
      }),
    ];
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
