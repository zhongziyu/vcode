export type TerminalInputSnapshot = {
  terminalId: string;
  running: boolean;
};

export type TerminalInputQueueError = {
  terminalId: string;
  message: string;
  error: unknown;
};

export type TerminalInputQueueOptions = {
  getSnapshot: () => TerminalInputSnapshot;
  write: (terminalId: string, data: string) => Promise<void>;
  onError: (error: TerminalInputQueueError) => void;
};

export type TerminalInputQueue = {
  write: (data: string) => void;
  reset: () => void;
  flush: () => Promise<void>;
};

export function createTerminalInputQueue(
  options: TerminalInputQueueOptions,
): TerminalInputQueue {
  let chain = Promise.resolve();
  let generation = 0;

  return {
    write(data: string) {
      const queuedGeneration = generation;
      const snapshot = options.getSnapshot();
      if (!snapshot.running || !snapshot.terminalId) {
        return;
      }

      const terminalId = snapshot.terminalId;
      chain = chain
        .catch(() => {})
        .then(async () => {
          if (queuedGeneration !== generation) {
            return;
          }

          const currentSnapshot = options.getSnapshot();
          if (!currentSnapshot.running || currentSnapshot.terminalId !== terminalId) {
            return;
          }

          await options.write(terminalId, data);
        })
        .catch((error) => {
          if (queuedGeneration !== generation) {
            return;
          }

          const currentSnapshot = options.getSnapshot();
          if (currentSnapshot.terminalId !== terminalId) {
            return;
          }

          options.onError({
            terminalId,
            message: terminalInputErrorMessage(error),
            error,
          });
        });
    },

    reset() {
      generation += 1;
      chain = Promise.resolve();
    },

    flush() {
      return chain;
    },
  };
}

function terminalInputErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
