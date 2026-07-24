import type { DirectorySession } from "./directorySession";
import { beginDirectoryRefreshAfterChange, type DirectoryChangeRefreshPlan } from "./directorySession";
import { parentRemotePath } from "../shared/remotePath";

export type DirectoryMutation =
  | { kind: "create"; parentPath: string }
  | { kind: "rename"; path: string }
  | { kind: "delete"; path: string };

export type DirectoryMutationRefreshPlan =
  DirectoryChangeRefreshPlan & {
    changedPath: string;
    mutation: DirectoryMutation;
  };

export function directoryRefreshPathForMutation(mutation: DirectoryMutation) {
  switch (mutation.kind) {
    case "create":
      return mutation.parentPath;
    case "rename":
    case "delete":
      return parentRemotePath(mutation.path);
  }
}

export function beginDirectoryRefreshAfterMutation(
  session: DirectorySession,
  mutation: DirectoryMutation,
): DirectoryMutationRefreshPlan {
  const changedPath = directoryRefreshPathForMutation(mutation);
  const plan = beginDirectoryRefreshAfterChange(session, changedPath);

  switch (plan.kind) {
    case "notConnected":
      return {
        kind: "notConnected",
        session: plan.session,
        changedPath,
        mutation,
      };
    case "markChanged":
      return {
        kind: "markChanged",
        session: plan.session,
        changedPath,
        mutation,
      };
    case "refreshCurrent":
      return {
        kind: "refreshCurrent",
        session: plan.session,
        request: plan.request,
        changedPath,
        mutation,
      };
  }
}
