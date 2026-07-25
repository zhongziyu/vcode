export type TerminalOutputChunk = {
  terminalId: string;
  serial: number;
  data: string;
};

export type TerminalDisplayOutput = {
  terminalId: string;
  serial: number;
  data: string;
};

export type TerminalOutputState = {
  backendSerial: number;
  displaySerial: number;
};

export type TerminalOutputGap = {
  expectedSerial: number;
  receivedSerial: number;
};

export type TerminalOutputApplyResult = {
  state: TerminalOutputState;
  output: TerminalDisplayOutput | null;
  gap: TerminalOutputGap | null;
};

export function createTerminalOutputState(): TerminalOutputState {
  return {
    backendSerial: 0,
    displaySerial: 0,
  };
}

export function applyTerminalOutputChunks(
  state: TerminalOutputState,
  outputs: TerminalOutputChunk[],
): TerminalOutputApplyResult {
  const pendingOutputs = outputs
    .filter((output) => output.serial > state.backendSerial)
    .sort((left, right) => left.serial - right.serial);

  if (pendingOutputs.length === 0) {
    return {
      state,
      output: null,
      gap: null,
    };
  }

  const lastOutput = pendingOutputs[pendingOutputs.length - 1];
  const gap = findTerminalOutputGap(state.backendSerial, pendingOutputs);
  const nextState = {
    backendSerial: lastOutput.serial,
    displaySerial: state.displaySerial + 1,
  };

  return {
    state: nextState,
    output: {
      terminalId: lastOutput.terminalId,
      data: pendingOutputs.map((output) => output.data).join(""),
      serial: nextState.displaySerial,
    },
    gap,
  };
}

function findTerminalOutputGap(
  backendSerial: number,
  outputs: TerminalOutputChunk[],
): TerminalOutputGap | null {
  let expectedSerial = backendSerial + 1;

  for (const output of outputs) {
    if (output.serial > expectedSerial) {
      return {
        expectedSerial,
        receivedSerial: output.serial,
      };
    }

    expectedSerial = output.serial + 1;
  }

  return null;
}
