export type ConnectionDependentResetStep =
  | "entry mutation"
  | "delete workspace"
  | "download workspace"
  | "Agent panel"
  | "file open"
  | "file persistence"
  | "dirty-file prompt"
  | "Terminal workspace"
  | "Agent process"
  | "file view";

export type ConnectionDependentResetFailure = {
  step: ConnectionDependentResetStep;
  error: unknown;
};

export type ConnectionDependentResetCoordinatorOptions = {
  resetEntryMutation: () => void;
  resetDeleteWorkspace: () => void;
  resetDownloadWorkspace: () => void;
  invalidateAgentPanel: () => void;
  resetFileOpen: () => void;
  resetFilePersistence: () => void;
  resetDirtyFile: () => void;
  resetTerminalWorkspace: () => void;
  resetAgentProcess: () => void;
  clearFileView: () => void;
};

export class ConnectionDependentResetError extends Error {
  readonly failures: readonly ConnectionDependentResetFailure[];

  constructor(failures: readonly ConnectionDependentResetFailure[]) {
    super(
      `Connection reset incomplete: ${failures.map(({ step }) => step).join(", ")}`,
    );
    this.name = "ConnectionDependentResetError";
    this.failures = failures;
  }
}

export function createConnectionDependentResetCoordinator(
  options: ConnectionDependentResetCoordinatorOptions,
) {
  const steps: ReadonlyArray<{
    name: ConnectionDependentResetStep;
    reset: () => void;
  }> = [
    { name: "entry mutation", reset: options.resetEntryMutation },
    { name: "delete workspace", reset: options.resetDeleteWorkspace },
    { name: "Agent panel", reset: options.invalidateAgentPanel },
    { name: "file open", reset: options.resetFileOpen },
    { name: "file persistence", reset: options.resetFilePersistence },
    { name: "dirty-file prompt", reset: options.resetDirtyFile },
    { name: "download workspace", reset: options.resetDownloadWorkspace },
    { name: "Terminal workspace", reset: options.resetTerminalWorkspace },
    { name: "Agent process", reset: options.resetAgentProcess },
    { name: "file view", reset: options.clearFileView },
  ];

  function reset() {
    const failures: ConnectionDependentResetFailure[] = [];
    for (const step of steps) {
      try {
        step.reset();
      } catch (error) {
        failures.push({ step: step.name, error });
      }
    }

    if (failures.length > 0) {
      throw new ConnectionDependentResetError(failures);
    }
  }

  return { reset };
}
