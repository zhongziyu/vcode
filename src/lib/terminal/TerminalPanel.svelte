<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import type { IDisposable, Terminal as XtermTerminal } from "@xterm/xterm";
  import type { FitAddon } from "@xterm/addon-fit";
  import "@xterm/xterm/css/xterm.css";
  import { Terminal as TerminalIcon, X } from "lucide-svelte";
  import {
    terminalPanelBodyLine,
    terminalPanelTitle,
    type TerminalPanelOutput,
    type TerminalPanelState,
  } from "./terminalPanelModel";

  export let state: TerminalPanelState;
  export let output: TerminalPanelOutput | null = null;
  export let onClose: () => void | Promise<void> = () => {};
  export let onReady: (cols: number, rows: number) => void | Promise<void> = () => {};
  export let onInput: (data: string) => void | Promise<void> = () => {};
  export let onResize: (cols: number, rows: number) => void | Promise<void> = () => {};
  export let onError: (message: string) => void | Promise<void> = () => {};

  let viewportElement: HTMLDivElement | null = null;
  let terminalElement: HTMLDivElement | null = null;
  let terminal: XtermTerminal | null = null;
  let fitAddon: FitAddon | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let disposables: IDisposable[] = [];
  let loadingTerminal = false;
  let terminalGeneration = -1;
  let previousFocusRequest = 0;
  let previousOutputSerial = -1;
  let pendingOutput = "";
  let hasOutput = false;
  let observedGeneration = -1;
  let terminalInputArmed = false;
  let showTerminalEmulator = false;
  let bodyLine = "";
  let fallbackLine = "";
  let localInputPreview = "";
  let lastReportedCols = 0;
  let lastReportedRows = 0;

  $: showTerminalEmulator =
    state.open &&
    Boolean(state.connectionId) &&
    (state.status === "ready" || state.status === "starting" || state.status === "running");
  $: bodyLine = terminalPanelBodyLine(state);
  $: fallbackLine =
    state.status === "running" && !hasOutput
      ? `Connected ${localInputPreview}`
      : bodyLine;

  $: if (state.open && state.focusRequest !== previousFocusRequest) {
    previousFocusRequest = state.focusRequest;
    void tick().then(() => {
      focusTerminal();
    });
  }

  $: if (state.generation !== observedGeneration) {
    observedGeneration = state.generation;
    pendingOutput = "";
    hasOutput = false;
    terminalInputArmed = false;
    localInputPreview = "";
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
      localInputPreview = "";
      if (terminal) {
        writeTerminalOutput(output.data);
      } else {
        pendingOutput += output.data;
      }
      if (wasWaitingForFirstOutput) {
        void tick().then(() => {
          focusTerminal();
        });
      }
    }
  }

  onMount(() => {
    window.addEventListener("pointerdown", handleWindowPointerdown, true);
    window.addEventListener("keydown", handleWindowFallbackKeydown, true);
    window.addEventListener("paste", handleWindowFallbackPaste, true);

    return () => {
      window.removeEventListener("pointerdown", handleWindowPointerdown, true);
      window.removeEventListener("keydown", handleWindowFallbackKeydown, true);
      window.removeEventListener("paste", handleWindowFallbackPaste, true);
    };
  });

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
      disposables = [
        nextTerminal.onData((data) => {
          void onInput(data);
        }),
        nextTerminal.onResize(({ cols, rows }) => {
          reportTerminalSize(cols, rows);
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
      focusTerminal();
      void onReady(terminal.cols, terminal.rows);
    } catch (error) {
      void onError(error instanceof Error ? error.message : String(error));
    } finally {
      loadingTerminal = false;
    }
  }

  function fitTerminal() {
    try {
      fitAddon?.fit();
      if (terminal) {
        reportTerminalSize(terminal.cols, terminal.rows);
      }
    } catch {
      // The container can briefly have no measurable size while Svelte updates layout.
    }
  }

  function reportTerminalSize(cols: number, rows: number) {
    if (cols === lastReportedCols && rows === lastReportedRows) {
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
    terminalInputArmed = false;
    localInputPreview = "";
    lastReportedCols = 0;
    lastReportedRows = 0;
  }

  function focusTerminal() {
    terminalInputArmed = true;
    if (terminal) {
      terminal.focus();
      return;
    }

    viewportElement?.focus({ preventScroll: true });
  }

  function handleFallbackKeydown(event: KeyboardEvent) {
    if (!canUseFallbackInput(event.target)) {
      return;
    }

    const data = terminalKeyData(event);
    if (!data) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (!hasOutput) {
      applyLocalInputPreview(data);
    }
    void onInput(data);
  }

  function handleFallbackPaste(event: ClipboardEvent) {
    if (!canUseFallbackInput(event.target)) {
      return;
    }

    const data = event.clipboardData?.getData("text") ?? "";
    if (!data) {
      return;
    }

    event.preventDefault();
    if (!hasOutput) {
      applyLocalInputPreview(data);
    }
    void onInput(data);
  }

  function handleWindowPointerdown(event: PointerEvent) {
    if (!state.open) {
      terminalInputArmed = false;
      return;
    }

    terminalInputArmed = isEventInsideTerminal(event.target);
  }

  function handleWindowFallbackKeydown(event: KeyboardEvent) {
    handleFallbackKeydown(event);
  }

  function handleWindowFallbackPaste(event: ClipboardEvent) {
    handleFallbackPaste(event);
  }

  function canUseFallbackInput(target: EventTarget | null) {
    return (
      showTerminalEmulator &&
      state.status === "running" &&
      Boolean(state.terminalId) &&
      !terminal &&
      terminalInputArmed &&
      !isEditableOutsideTerminal(target)
    );
  }

  function isEventInsideTerminal(target: EventTarget | null) {
    return target instanceof Node && Boolean(viewportElement?.contains(target));
  }

  function isEditableOutsideTerminal(target: EventTarget | null) {
    if (!(target instanceof Element)) {
      return false;
    }

    if (isEventInsideTerminal(target)) {
      return false;
    }

    return Boolean(
      target.closest(
        "input, textarea, select, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only'], .monaco-editor",
      ),
    );
  }

  function applyLocalInputPreview(data: string) {
    switch (data) {
      case "\r":
        localInputPreview += "\n";
        return;
      case "\x7f":
        localInputPreview = localInputPreview.slice(0, -1);
        return;
      case "\x03":
        localInputPreview += "^C\n";
        return;
      case "\x04":
        localInputPreview += "^D";
        return;
      case "\x0c":
        localInputPreview = "";
        return;
      default:
        if (!data.startsWith("\x1b")) {
          localInputPreview += data;
        }
    }
  }

  function terminalKeyData(event: KeyboardEvent) {
    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      const key = event.key.toLowerCase();
      if (key === "c") return "\x03";
      if (key === "d") return "\x04";
      if (key === "l") return "\x0c";
    }

    switch (event.key) {
      case "Enter":
        return "\r";
      case "Backspace":
        return "\x7f";
      case "Tab":
        return "\t";
      case "ArrowUp":
        return "\x1b[A";
      case "ArrowDown":
        return "\x1b[B";
      case "ArrowRight":
        return "\x1b[C";
      case "ArrowLeft":
        return "\x1b[D";
      case "Home":
        return "\x1b[H";
      case "End":
        return "\x1b[F";
      default:
        if (!event.ctrlKey && !event.metaKey && event.key.length === 1) {
          return event.key;
        }

        return "";
    }
  }
</script>

{#if state.open}
  <section class="terminal-panel" aria-label="Terminal">
    <header class="terminal-header">
      <div class="terminal-title" title={terminalPanelTitle(state)}>
        <TerminalIcon size={15} />
        <span>{terminalPanelTitle(state)}</span>
      </div>
      <span class="terminal-state">{state.message}</span>
      <button
        class="terminal-close-button"
        type="button"
        title="Close terminal"
        onclick={onClose}
      >
        <X size={15} />
      </button>
    </header>
    <div
      bind:this={viewportElement}
      class="terminal-viewport"
      role="textbox"
      aria-multiline="true"
      aria-readonly="true"
      tabindex="0"
      onpointerdown={focusTerminal}
      onkeydown={handleFallbackKeydown}
      onpaste={handleFallbackPaste}
    >
      {#if showTerminalEmulator}
        <div
          class="terminal-xterm"
          bind:this={terminalElement}
        ></div>
        {#if !terminal && fallbackLine}
          <pre class="terminal-placeholder">{fallbackLine}<span class="terminal-fallback-cursor"></span></pre>
        {/if}
      {:else if bodyLine}
        <pre>{bodyLine}</pre>
      {/if}
    </div>
  </section>
{/if}
