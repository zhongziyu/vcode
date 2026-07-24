<script lang="ts">
  import { onDestroy, tick } from "svelte";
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
  }

  $: if (shouldShowTerminalEmulator()) {
    void ensureTerminal();
  }

  $: if (!shouldShowTerminalEmulator() && terminal) {
    destroyTerminal();
  }

  $: if (terminal && terminalGeneration !== state.generation) {
    destroyTerminal();
    if (shouldShowTerminalEmulator()) {
      void ensureTerminal();
    }
  }

  $: if (output && output.serial !== previousOutputSerial) {
    previousOutputSerial = output.serial;
    if (output.terminalId === state.terminalId) {
      hasOutput = true;
      if (terminal) {
        terminal.write(output.data);
      } else {
        pendingOutput += output.data;
      }
    }
  }

  onDestroy(() => {
    destroyTerminal();
  });

  function shouldShowTerminalEmulator() {
    return (
      state.open &&
      Boolean(state.connectionId) &&
      (state.status === "ready" || state.status === "starting" || state.status === "running")
    );
  }

  async function ensureTerminal() {
    if (loadingTerminal || terminal || !shouldShowTerminalEmulator()) {
      return;
    }

    loadingTerminal = true;
    const generation = state.generation;

    try {
      await tick();
      if (!terminalElement || !shouldShowTerminalEmulator() || terminalGeneration !== -1) {
        return;
      }

      const [{ Terminal: Xterm }, { FitAddon: XtermFitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);

      if (!terminalElement || !shouldShowTerminalEmulator() || state.generation !== generation) {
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
          void onResize(cols, rows);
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
        terminal.write(pendingOutput);
        pendingOutput = "";
      }
      terminal.focus();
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
    } catch {
      // The container can briefly have no measurable size while Svelte updates layout.
    }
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
  }

  function focusTerminal() {
    if (terminal && hasOutput) {
      terminal.focus();
      return;
    }

    viewportElement?.focus({ preventScroll: true });
  }

  function handleFallbackKeydown(event: KeyboardEvent) {
    if (!shouldShowTerminalEmulator() || document.activeElement !== viewportElement) {
      return;
    }

    const data = terminalKeyData(event);
    if (!data) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    void onInput(data);
  }

  function handleFallbackPaste(event: ClipboardEvent) {
    if (!shouldShowTerminalEmulator() || document.activeElement !== viewportElement) {
      return;
    }

    const data = event.clipboardData?.getData("text") ?? "";
    if (!data) {
      return;
    }

    event.preventDefault();
    void onInput(data);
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

  function terminalFallbackLine() {
    if (state.status === "running" && !hasOutput) {
      return "Connected |";
    }

    return terminalPanelBodyLine(state);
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
      {#if shouldShowTerminalEmulator()}
        <div class="terminal-xterm" bind:this={terminalElement}></div>
        {#if (!terminal || !hasOutput) && terminalFallbackLine()}
          <pre class="terminal-placeholder">{terminalFallbackLine()}</pre>
        {/if}
      {:else if terminalPanelBodyLine(state)}
        <pre>{terminalPanelBodyLine(state)}</pre>
      {/if}
    </div>
  </section>
{/if}
