<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import type { IDisposable, Terminal as XtermTerminal } from "@xterm/xterm";
  import type { FitAddon } from "@xterm/addon-fit";
  import "@xterm/xterm/css/xterm.css";
  import {
    terminalPanelBodyLine,
    type TerminalPanelOutput,
    type TerminalPanelState,
  } from "./terminalPanelModel";

  export let state: TerminalPanelState;
  export let output: TerminalPanelOutput | null = null;
  export let active = false;
  export let onReady: (cols: number, rows: number) => void | Promise<void> = () => {};
  export let onInput: (data: string) => void | Promise<void> = () => {};
  export let onResize: (cols: number, rows: number) => void | Promise<void> = () => {};
  export let onProcessTitle: (title: string) => void | Promise<void> = () => {};
  export let onError: (message: string) => void | Promise<void> = () => {};

  let terminalElement: HTMLDivElement | null = null;
  let terminal: XtermTerminal | null = null;
  let fitAddon: FitAddon | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let disposables: IDisposable[] = [];
  let loadingTerminal = false;
  let terminalGeneration = -1;
  let previousFocusRequest = 0;
  let previousOutputSerial = -1;
  let previousActive = false;
  let pendingOutput = "";
  let hasOutput = false;
  let observedGeneration = -1;
  let showTerminalEmulator = false;
  let bodyLine = "";
  let lastReportedCols = 0;
  let lastReportedRows = 0;

  $: showTerminalEmulator =
    state.open &&
    Boolean(state.connectionId) &&
    (state.status === "ready" || state.status === "starting" || state.status === "running");
  $: bodyLine = terminalPanelBodyLine(state);

  $: if (active && state.open && state.focusRequest !== previousFocusRequest) {
    previousFocusRequest = state.focusRequest;
    void tick().then(() => {
      focusTerminal();
    });
  }

  $: if (active !== previousActive) {
    previousActive = active;
    if (active) {
      void tick().then(() => {
        fitTerminal();
        refreshTerminal();
        focusTerminal();
      });
    } else {
      terminal?.blur();
    }
  }

  $: if (state.generation !== observedGeneration) {
    observedGeneration = state.generation;
    pendingOutput = "";
    hasOutput = false;
    previousOutputSerial = -1;
    lastReportedCols = 0;
    lastReportedRows = 0;
  }

  $: if (showTerminalEmulator) {
    void ensureTerminal();
  }

  $: if (!showTerminalEmulator && terminal) {
    destroyTerminal();
  }

  $: if (terminal && terminalGeneration !== state.generation) {
    destroyTerminal();
    if (showTerminalEmulator) {
      void ensureTerminal();
    }
  }

  $: if (output && output.serial !== previousOutputSerial) {
    previousOutputSerial = output.serial;
    if (output.terminalId === state.terminalId) {
      const wasWaitingForFirstOutput = !hasOutput;
      hasOutput = true;
      if (terminal) {
        writeTerminalOutput(output.data);
      } else {
        pendingOutput += output.data;
      }
      if (active && wasWaitingForFirstOutput) {
        void tick().then(() => {
          focusTerminal();
        });
      }
    }
  }

  onDestroy(() => {
    destroyTerminal();
  });

  async function ensureTerminal() {
    if (loadingTerminal || terminal || !showTerminalEmulator) {
      return;
    }

    loadingTerminal = true;
    const generation = state.generation;

    try {
      await tick();
      if (!terminalElement || !showTerminalEmulator || terminalGeneration !== -1) {
        return;
      }

      const [{ Terminal: Xterm }, { FitAddon: XtermFitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);

      if (!terminalElement || !showTerminalEmulator || state.generation !== generation) {
        return;
      }

      const nextTerminal = new Xterm({
        cursorBlink: true,
        fontFamily: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace',
        fontSize: 13,
        lineHeight: 1.25,
        scrollback: 2000,
        theme: {
          background: "#1e1e1e",
          foreground: "#d4d4d4",
          cursor: "#d4d4d4",
          selectionBackground: "#264f78",
          black: "#000000",
          red: "#cd3131",
          green: "#0dbc79",
          yellow: "#e5e510",
          blue: "#2472c8",
          magenta: "#bc3fbc",
          cyan: "#11a8cd",
          white: "#e5e5e5",
          brightBlack: "#666666",
          brightRed: "#f14c4c",
          brightGreen: "#23d18b",
          brightYellow: "#f5f543",
          brightBlue: "#3b8eea",
          brightMagenta: "#d670d6",
          brightCyan: "#29b8db",
          brightWhite: "#e5e5e5",
        },
      });
      const nextFitAddon = new XtermFitAddon();

      nextTerminal.loadAddon(nextFitAddon);
      nextTerminal.open(terminalElement);
      nextTerminal.attachCustomKeyEventHandler((event) => (
        handleTerminalKey(nextTerminal, event)
      ));
      disposables = [
        nextTerminal.onData((data) => {
          void onInput(data);
        }),
        nextTerminal.onResize(({ cols, rows }) => {
          reportTerminalSize(cols, rows);
        }),
        nextTerminal.onTitleChange((title) => {
          void onProcessTitle(title);
        }),
      ];

      terminal = nextTerminal;
      fitAddon = nextFitAddon;
      terminalGeneration = generation;
      resizeObserver = new ResizeObserver(() => {
        fitTerminal();
      });
      resizeObserver.observe(terminalElement);
      fitTerminal();
      if (pendingOutput) {
        writeTerminalOutput(pendingOutput);
        pendingOutput = "";
      }
      if (active) {
        focusTerminal();
      }
      void onReady(terminal.cols, terminal.rows);
    } catch (error) {
      void onError(error instanceof Error ? error.message : String(error));
    } finally {
      loadingTerminal = false;
    }
  }

  function fitTerminal() {
    if (!active || !terminalElement || !hasVisibleSize(terminalElement)) {
      return;
    }

    try {
      fitAddon?.fit();
      if (terminal) {
        reportTerminalSize(terminal.cols, terminal.rows);
      }
    } catch {
      // The container can briefly have no measurable size while Svelte updates layout.
    }
  }

  function refreshTerminal() {
    try {
      if (terminal && active) {
        terminal.refresh(0, Math.max(0, terminal.rows - 1));
      }
    } catch {
      // Refresh is best-effort after switching between stacked terminal views.
    }
  }

  function reportTerminalSize(cols: number, rows: number) {
    if (!active || (cols === lastReportedCols && rows === lastReportedRows)) {
      return;
    }

    lastReportedCols = cols;
    lastReportedRows = rows;
    void onResize(cols, rows);
  }

  function writeTerminalOutput(data: string) {
    const target = terminal;
    if (!target) {
      pendingOutput += data;
      return;
    }

    target.write(data, () => {
      target.scrollToBottom();
    });
  }

  function handleTerminalKey(target: XtermTerminal, event: KeyboardEvent) {
    if (!isCopySelectionShortcut(event)) {
      return true;
    }

    if (!target.hasSelection()) {
      return true;
    }

    event.preventDefault();
    event.stopPropagation();
    void copyTerminalSelection(target);
    return false;
  }

  async function copyTerminalSelection(target: XtermTerminal) {
    const selection = target.getSelection();
    if (!selection) {
      return;
    }

    try {
      await navigator.clipboard.writeText(selection);
    } catch (error) {
      void onError(`Copy failed: ${errorMessage(error)}`);
    }
  }

  function isCopySelectionShortcut(event: KeyboardEvent) {
    return (
      event.shiftKey &&
      !event.altKey &&
      (event.ctrlKey || event.metaKey) &&
      (event.code === "KeyC" || event.key.toLowerCase() === "c")
    );
  }

  function destroyTerminal() {
    resizeObserver?.disconnect();
    resizeObserver = null;
    for (const disposable of disposables) {
      disposable.dispose();
    }
    disposables = [];
    terminal?.dispose();
    terminal = null;
    fitAddon = null;
    terminalGeneration = -1;
    pendingOutput = "";
    hasOutput = false;
    lastReportedCols = 0;
    lastReportedRows = 0;
  }

  function focusTerminal() {
    if (active) {
      terminal?.focus();
    }
  }

  function hasVisibleSize(element: HTMLElement) {
    return element.clientWidth > 0 && element.clientHeight > 0;
  }

  function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
</script>

<div
  class="terminal-view"
  class:terminal-view-active={active}
  role="tabpanel"
  aria-hidden={!active}
>
  <div
    class="terminal-viewport"
    role="textbox"
    aria-multiline="true"
    aria-readonly="true"
    tabindex={active ? 0 : -1}
    onpointerdown={focusTerminal}
  >
    {#if showTerminalEmulator}
      <div
        class="terminal-xterm"
        bind:this={terminalElement}
      ></div>
      {#if !terminal && bodyLine}
        <pre class="terminal-placeholder">{bodyLine}</pre>
      {/if}
    {:else if bodyLine}
      <pre>{bodyLine}</pre>
    {/if}
  </div>
</div>
