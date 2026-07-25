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

  const { continuousOutputs, gap } = splitContinuousTerminalOutputs(
    state.backendSerial,
    pendingOutputs,
  );

  if (continuousOutputs.length === 0) {
    return {
      state,
      output: null,
      gap,
    };
  }

  const lastOutput = continuousOutputs[continuousOutputs.length - 1];
  const nextState = {
    backendSerial: lastOutput.serial,
    displaySerial: state.displaySerial + 1,
  };

  return {
    state: nextState,
    output: {
      terminalId: lastOutput.terminalId,
      data: continuousOutputs.map((output) => output.data).join(""),
      serial: nextState.displaySerial,
    },
    gap,
  };
}

function splitContinuousTerminalOutputs(
  backendSerial: number,
  outputs: TerminalOutputChunk[],
): {
  continuousOutputs: TerminalOutputChunk[];
  gap: TerminalOutputGap | null;
} {
  let expectedSerial = backendSerial + 1;
  const continuousOutputs: TerminalOutputChunk[] = [];

  for (const output of outputs) {
    if (output.serial > expectedSerial) {
      return {
        continuousOutputs,
        gap: {
          expectedSerial,
          receivedSerial: output.serial,
        },
      };
    }

    continuousOutputs.push(output);
    expectedSerial = output.serial + 1;
  }

  return {
    continuousOutputs,
    gap: null,
  };
}
