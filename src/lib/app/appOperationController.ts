import {
  appOperationBusyMessage,
  beginAppOperation,
  finishAppOperation,
  isAppOperationBusy,
  replaceAppOperation,
  type AppOperationKind,
  type AppOperationState,
  type AppOperationToken,
} from "./appOperation";

export type AppOperationControllerOptions = {
  getState: () => AppOperationState;
  setState: (state: AppOperationState) => void;
  setStatus: (message: string) => void;
};

export function createAppOperationController(
  options: AppOperationControllerOptions,
) {
  function isBusy() {
    return isAppOperationBusy(options.getState());
  }

  function busyMessage() {
    return appOperationBusyMessage(options.getState());
  }

  function start(kind: AppOperationKind, label = "") {
    const operation = beginAppOperation(options.getState(), kind, label);
    if (operation.kind === "busy") {
      options.setStatus(
        appOperationBusyMessage(operation.state)
          || "Wait for the current operation",
      );
      return null;
    }

    options.setState(operation.state);
    return operation.token;
  }

  function replace(
    token: AppOperationToken | null,
    kind: AppOperationKind,
    label = "",
  ) {
    if (!token) {
      return null;
    }

    const operation = replaceAppOperation(
      options.getState(),
      token,
      kind,
      label,
    );
    if (operation.kind === "stale") {
      return null;
    }

    options.setState(operation.state);
    return operation.token;
  }

  function finish(token: AppOperationToken | null) {
    if (!token) {
      return false;
    }

    const operation = finishAppOperation(options.getState(), token);
    if (operation.kind === "stale") {
      return false;
    }

    options.setState(operation.state);
    return true;
  }

  return {
    isBusy,
    busyMessage,
    start,
    replace,
    finish,
  };
}
